
'use strict';

const crypto = require('crypto');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { getStore } = require('@netlify/blobs');

const STORE_NAME = 'flow-ai-media';

const MAX_TOTAL_DURATION = 30;
const MAX_SCENE_DURATION = 8.5;
const MAX_SCENES = 30;
const MAX_INPUT_BYTES = 100 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 100 * 1024 * 1024;

const ASPECT_RATIOS = {
  '16:9': { width: 1280, height: 720 },
  '9:16': { width: 720, height: 1280 },
  '1:1': { width: 720, height: 720 }
};

function getMediaStore() {
  const siteID = String(
    process.env.NETLIFY_SITE_ID || ''
  ).trim();

  const token = String(
    process.env.NETLIFY_AUTH_TOKEN || ''
  ).trim();

  if (!siteID || !token) {
    throw new Error(
      'Netlify storage credentials are not configured.'
    );
  }

  return getStore({
    name: STORE_NAME,
    siteID,
    token
  });
}

function runCommand(command, args, timeout = 180000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      child.kill('SIGKILL');

      if (!settled) {
        settled = true;
        reject(new Error(`${command} timed out.`));
      }
    }, timeout);

    child.stdout.on('data', (data) => {
      if (stdout.length < 1024 * 1024) {
        stdout += data.toString();
      }
    });

    child.stderr.on('data', (data) => {
      if (stderr.length < 12000) {
        stderr += data.toString();
      }
    });

    child.on('error', (error) => {
      if (settled) return;

      settled = true;
      clearTimeout(timer);
      reject(error);
    });

    child.on('close', (code) => {
      if (settled) return;

      settled = true;
      clearTimeout(timer);

      if (code !== 0) {
        return reject(
          new Error(
            `${command} failed: ${stderr.slice(-3000)}`
          )
        );
      }

      resolve({ stdout, stderr });
    });
  });
}

function validateStorageKey(key, userId) {
  if (
    typeof key !== 'string' ||
    !key.trim() ||
    key.length > 1024
  ) {
    throw new Error('Invalid scene storage key.');
  }

  const normalizedUserId = String(userId);

  if (!key.startsWith(`${normalizedUserId}/`)) {
    throw new Error(
      'Scene storage key does not belong to this user.'
    );
  }

  if (
    key.includes('..') ||
    key.startsWith('/') ||
    key.includes('\\')
  ) {
    throw new Error('Unsafe scene storage key.');
  }

  return key;
}

function getSceneStorageKey(scene, userId) {
  return validateStorageKey(
    scene.videoStorageKey || scene.storageKey,
    userId
  );
}

function getAspectRatio(value) {
  const ratio = ASPECT_RATIOS[value || '16:9'];

  if (!ratio) {
    throw new Error('Unsupported video aspect ratio.');
  }

  return ratio;
}

function validatePayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Render payload is required.');
  }

  if (!payload.userId) {
    throw new Error('Render user ID is required.');
  }

  if (
    !Array.isArray(payload.scenes) ||
    payload.scenes.length === 0 ||
    payload.scenes.length > MAX_SCENES
  ) {
    throw new Error('Invalid render scene list.');
  }

  let totalDuration = 0;

  for (const scene of payload.scenes) {
    const duration = Number(scene.duration);

    if (
      !Number.isFinite(duration) ||
      duration <= 0 ||
      duration > MAX_SCENE_DURATION
    ) {
      throw new Error(
        'Every scene must be between 0 and 8.5 seconds.'
      );
    }

    getSceneStorageKey(scene, payload.userId);

    totalDuration += duration;
  }

  if (
    totalDuration > MAX_TOTAL_DURATION ||
    totalDuration <= 0
  ) {
    throw new Error(
      'Combined video duration cannot exceed 30 seconds.'
    );
  }

  if (payload.totalDuration !== undefined) {
    const requestedDuration = Number(payload.totalDuration);

    if (
      !Number.isFinite(requestedDuration) ||
      requestedDuration <= 0 ||
      requestedDuration > MAX_TOTAL_DURATION ||
      totalDuration > requestedDuration + 0.1
    ) {
      throw new Error('Invalid requested video duration.');
    }
  }

  return totalDuration;
}

async function downloadScene(store, storageKey, directory, index) {
  const data = await store.get(storageKey, {
    type: 'arrayBuffer'
  });

  if (!data) {
    throw new Error(
      `Scene ${index + 1} video was not found in storage.`
    );
  }

  const buffer = Buffer.from(data);

  if (
    buffer.length === 0 ||
    buffer.length > MAX_INPUT_BYTES
  ) {
    throw new Error(
      `Scene ${index + 1} has an invalid file size.`
    );
  }

  const filePath = path.join(
    directory,
    `scene-${index + 1}-source.mp4`
  );

  await fs.writeFile(filePath, buffer);

  return filePath;
}

async function hasAudioStream(filePath) {
  const result = await runCommand('ffprobe', [
    '-v', 'error',
    '-select_streams', 'a:0',
    '-show_entries', 'stream=codec_type',
    '-of', 'json',
    filePath
  ], 30000);

  const data = JSON.parse(result.stdout || '{}');

  return Array.isArray(data.streams) &&
    data.streams.length > 0;
}

async function normalizeScene(
  inputPath,
  outputPath,
  duration,
  dimensions
) {
  const width = dimensions.width;
  const height = dimensions.height;

  const videoFilter =
    `scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,` +
    'setsar=1,fps=30,format=yuv420p';

  const audioExists = await hasAudioStream(inputPath);

  const args = [
    '-y',
    '-i', inputPath
  ];

  if (!audioExists) {
    args.push(
      '-f', 'lavfi',
      '-t', String(duration),
      '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000'
    );
  }

  args.push(
    '-t', String(duration),
    '-map', '0:v:0',
    '-map', audioExists ? '0:a:0' : '1:a:0',
    '-vf', videoFilter,
    '-af', 'apad,atrim=duration=' + duration,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '23',
    '-profile:v', 'high',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-ar', '48000',
    '-ac', '2',
    '-movflags', '+faststart',
    '-shortest',
    outputPath
  );

  await runCommand('ffmpeg', args, 180000);

  const stats = await fs.stat(outputPath);

  if (!stats.size) {
    throw new Error('FFmpeg produced an empty scene.');
  }
}

function escapeConcatPath(filePath) {
  return filePath.replace(/'/g, "'\\''");
}

async function concatenateScenes(scenePaths, outputPath) {
  const listPath = path.join(
    path.dirname(outputPath),
    'scenes.txt'
  );

  const contents = scenePaths
    .map((filePath) => {
      return `file '${escapeConcatPath(filePath)}'`;
    })
    .join('\n');

  await fs.writeFile(listPath, contents, 'utf8');

  await runCommand('ffmpeg', [
    '-y',
    '-f', 'concat',
    '-safe', '0',
    '-i', listPath,
    '-c', 'copy',
    '-movflags', '+faststart',
    outputPath
  ], 180000);

  return outputPath;
}

async function uploadFinalVideo(
  outputPath,
  userId,
  taskId
) {
  const stats = await fs.stat(outputPath);

  if (
    !stats.size ||
    stats.size > MAX_OUTPUT_BYTES
  ) {
    throw new Error(
      'Rendered video exceeds the allowed output size.'
    );
  }

  const buffer = await fs.readFile(outputPath);

  const store = getMediaStore();

  const safeUserId = String(userId).replace(
    /[^a-zA-Z0-9_-]/g,
    '_'
  );

  const storageKey =
    `${safeUserId}/exports/${Date.now()}-${taskId}.mp4`;

  await store.set(storageKey, buffer, {
    metadata: {
      contentType: 'video/mp4',
      fileName: `${taskId}.mp4`,
      userId: String(userId),
      taskId,
      category: 'exports'
    }
  });

  return {
    storageKey,
    contentType: 'video/mp4',
    size: stats.size,
    fileName: `${taskId}.mp4`
  };
}

async function renderVideo(payload, options = {}) {
  const totalDuration = validatePayload(payload);

  const taskId = crypto.randomUUID();

  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), 'flow-render-')
  );

  const dimensions = getAspectRatio(
    payload.aspectRatio || '16:9'
  );

  const store = getMediaStore();

  const normalizedPaths = [];

  const reportProgress = async (value) => {
    if (typeof options.onProgress === 'function') {
      await options.onProgress(value);
    }
  };

  try {
    await reportProgress(3);

    for (let index = 0; index < payload.scenes.length; index += 1) {
      const scene = payload.scenes[index];

      const sourcePath = await downloadScene(
        store,
        getSceneStorageKey(scene, payload.userId),
        directory,
        index
      );

      const normalizedPath = path.join(
        directory,
        `scene-${index + 1}.mp4`
      );

      await normalizeScene(
        sourcePath,
        normalizedPath,
        Number(scene.duration),
        dimensions
      );

      normalizedPaths.push(normalizedPath);

      await reportProgress(
        5 + Math.round(
          ((index + 1) / payload.scenes.length) * 65
        )
      );
    }

    const outputPath = path.join(
      directory,
      'flow-final.mp4'
    );

    await concatenateScenes(
      normalizedPaths,
      outputPath
    );

    await reportProgress(85);

    const uploaded = await uploadFinalVideo(
      outputPath,
      payload.userId,
      taskId
    );

    await reportProgress(100);

    return {
      success: true,
      taskId,
      storageKey: uploaded.storageKey,
      contentType: uploaded.contentType,
      size: uploaded.size,
      fileName: uploaded.fileName,
      duration: totalDuration,
      aspectRatio: payload.aspectRatio || '16:9'
    };
  } finally {
    await fs.rm(directory, {
      recursive: true,
      force: true
    }).catch(() => {});
  }
}

module.exports = {
  renderVideo,
  validatePayload,
  getAspectRatio
};
