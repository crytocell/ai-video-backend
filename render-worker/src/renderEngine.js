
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
const MAX_SCENES = 10;

const MAX_AUDIO_TRACKS_PER_SCENE = 20;
const MAX_INPUT_BYTES = 100 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 100 * 1024 * 1024;

const COMMAND_TIMEOUT = 3 * 60 * 1000;
const MAX_PROGRESS = 99;

const FRAME_RATE = 30;
const AUDIO_SAMPLE_RATE = 48000;

const ASPECT_RATIOS = {
  '16:9': {
    width: 1280,
    height: 720
  },
  '9:16': {
    width: 720,
    height: 1280
  },
  '1:1': {
    width: 720,
    height: 720
  }
};

// ============================================
// STORAGE
// ============================================

function getMediaStore() {
  const siteID = String(
    process.env.NETLIFY_SITE_ID || ''
  ).trim();

  const token = String(
    process.env.NETLIFY_AUTH_TOKEN || ''
  ).trim();

  if (!siteID || !token) {
    throw new Error(
      'NETLIFY_SITE_ID and NETLIFY_AUTH_TOKEN must be configured.'
    );
  }

  return getStore({
    name: STORE_NAME,
    siteID,
    token
  });
}

// Preserve the original user ID so the main API
// can verify ownership using the same storage key.
function sanitizeUserId(userId) {
  validateUserId(userId);
  return userId;
}

function validateStorageKey(key, userId, label) {
  if (
    typeof key !== 'string' ||
    !key.trim() ||
    key.startsWith('/') ||
    key.includes('..') ||
    key.includes('\\') ||
    key.includes('\0')
  ) {
    throw new Error(
      `${label} has an invalid storage key.`
    );
  }

  if (!key.startsWith(`${userId}/`)) {
    throw new Error(
      `${label} does not belong to the requested user.`
    );
  }

  return key;
}

async function downloadStorageFile(
  storageKey,
  destination,
  userId,
  label
) {
  validateStorageKey(
    storageKey,
    userId,
    label
  );

  const store = getMediaStore();

  const data = await store.get(storageKey, {
    type: 'arrayBuffer'
  });

  if (!data) {
    throw new Error(
      `${label} was not found in storage.`
    );
  }

  const buffer = Buffer.from(data);

  if (!buffer.length) {
    throw new Error(
      `${label} is empty.`
    );
  }

  if (buffer.length > MAX_INPUT_BYTES) {
    throw new Error(
      `${label} exceeds the 100 MB input limit.`
    );
  }

  await fs.writeFile(destination, buffer);

  return {
    size: buffer.length,
    path: destination
  };
}

async function uploadRenderedVideo(
  filePath,
  userId,
  taskId
) {
  const buffer = await fs.readFile(filePath);

  if (!buffer.length) {
    throw new Error(
      'Rendered video output is empty.'
    );
  }

  if (buffer.length > MAX_OUTPUT_BYTES) {
    throw new Error(
      'Rendered video exceeds the 100 MB output limit.'
    );
  }

  const safeUserId = sanitizeUserId(userId);

  const storageKey =
    `${safeUserId}/exports/${Date.now()}-${taskId}.mp4`;

  const store = getMediaStore();

  await store.set(storageKey, buffer, {
    metadata: {
      contentType: 'video/mp4',
      taskId,
      userId: safeUserId
    }
  });

  return {
    storageKey,
    size: buffer.length,
    contentType: 'video/mp4',
    fileName: `${taskId}.mp4`
  };
}

// ============================================
// COMMAND EXECUTION
// ============================================

function runCommand(
  command,
  args,
  timeout = COMMAND_TIMEOUT
) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'ignore', 'pipe']
    });

    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;

      settled = true;
      child.kill('SIGKILL');

      reject(
        new Error(
          `${command} timed out after ${timeout}ms.`
        )
      );
    }, timeout);

    child.stderr.on('data', (chunk) => {
      if (stderr.length < 12000) {
        stderr += chunk.toString();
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
            `${command} failed: ${stderr.slice(-5000)}`
          )
        );
      }

      resolve({
        code,
        stderr
      });
    });
  });
}

async function probeMedia(filePath) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffprobe', [
      '-v',
      'error',
      '-show_streams',
      '-show_format',
      '-of',
      'json',
      filePath
    ], {
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', reject);

    child.on('close', (code) => {
      if (code !== 0) {
        return reject(
          new Error(
            `FFprobe failed: ${stderr.slice(-3000)}`
          )
        );
      }

      try {
        resolve(JSON.parse(stdout));
      } catch (error) {
        reject(
          new Error(
            'Unable to read media information.'
          )
        );
      }
    });
  });
}

// ============================================
// VALIDATION HELPERS
// ============================================

function validateUserId(userId) {
  if (
    typeof userId !== 'string' ||
    !userId.trim() ||
    userId.length > 200 ||
    userId !== userId.trim() ||
    userId.includes('/') ||
    userId.includes('\\') ||
    userId.includes('\0')
  ) {
    throw new Error(
      'A valid user ID is required.'
    );
  }

  return userId;
}

function validateTaskId(taskId) {
  if (
    typeof taskId !== 'string' ||
    !/^[a-f0-9-]{36}$/i.test(taskId)
  ) {
    throw new Error(
      'A valid render task ID is required.'
    );
  }
}

function validateDuration(value, label, maximum) {
  const duration = Number(value);

  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > maximum
  ) {
    throw new Error(
      `${label} must be greater than 0 and no more than ${maximum} seconds.`
    );
  }

  return duration;
}

// ============================================
// AUDIO TRACK VALIDATION
// ============================================

function normalizeAudioTrack(
  track,
  sceneDuration,
  userId,
  label
) {
  if (!track || typeof track !== 'object') {
    throw new Error(
      `${label} is invalid.`
    );
  }

  const storageKey =
    track.storageKey ||
    track.audioStorageKey ||
    track.key;

  validateStorageKey(
    storageKey,
    userId,
    label
  );

  const startTime = Number(
    track.startTime ?? 0
  );

  const duration = track.duration == null
    ? sceneDuration - startTime
    : Number(track.duration);

  const volume = track.volume == null
    ? 1
    : Number(track.volume);

  if (
    !Number.isFinite(startTime) ||
    startTime < 0 ||
    startTime >= sceneDuration
  ) {
    throw new Error(
      `${label} has an invalid start time.`
    );
  }

  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    startTime + duration > sceneDuration + 0.05
  ) {
    throw new Error(
      `${label} exceeds its scene duration.`
    );
  }

  if (
    !Number.isFinite(volume) ||
    volume < 0 ||
    volume > 3
  ) {
    throw new Error(
      `${label} volume must be between 0 and 3.`
    );
  }

  return {
    storageKey,
    startTime,
    duration,
    volume
  };
}

// ============================================
// SCENE VALIDATION
// ============================================

function validateAndNormalizeScene(
  scene,
  index,
  userId
) {
  if (!scene || typeof scene !== 'object') {
    throw new Error(
      `Scene ${index + 1} is invalid.`
    );
  }

  const duration = validateDuration(
    scene.duration,
    `Scene ${index + 1}`,
    MAX_SCENE_DURATION
  );

  const videoStorageKey =
    scene.videoStorageKey ||
    scene.storageKey ||
    scene.videoKey;

  validateStorageKey(
    videoStorageKey,
    userId,
    `Scene ${index + 1} video`
  );

  const rawTracks = scene.audioTracks || [];

  if (
    !Array.isArray(rawTracks) ||
    rawTracks.length > MAX_AUDIO_TRACKS_PER_SCENE
  ) {
    throw new Error(
      `Scene ${index + 1} has too many audio tracks.`
    );
  }

  const audioTracks = rawTracks.map(
    (track, trackIndex) =>
      normalizeAudioTrack(
        track,
        duration,
        userId,
        `Scene ${index + 1} audio track ${trackIndex + 1}`
      )
  );

  return {
    sceneNumber: Number(
      scene.sceneNumber || index + 1
    ),
    duration,
    videoStorageKey,
    audioTracks,
    transition: scene.transition || 'cut'
  };
}

// ============================================
// BACKGROUND MUSIC VALIDATION
// ============================================

function normalizeBackgroundMusic(
  music,
  totalDuration,
  userId
) {
  if (music == null || music === false) {
    return null;
  }

  if (
    typeof music !== 'object' ||
    Array.isArray(music)
  ) {
    throw new Error(
      'Background music must be an object.'
    );
  }

  const storageKey =
    music.storageKey ||
    music.audioStorageKey ||
    music.key;

  validateStorageKey(
    storageKey,
    userId,
    'Background music'
  );

  const startTime = Number(
    music.startTime ?? 0
  );

  const duration = music.duration == null
    ? totalDuration - startTime
    : Number(music.duration);

  const volume = music.volume == null
    ? 0.25
    : Number(music.volume);

  if (
    !Number.isFinite(startTime) ||
    startTime < 0 ||
    startTime >= totalDuration
  ) {
    throw new Error(
      'Background music has an invalid start time.'
    );
  }

  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    startTime + duration > totalDuration + 0.05
  ) {
    throw new Error(
      'Background music exceeds the final video duration.'
    );
  }

  if (
    !Number.isFinite(volume) ||
    volume < 0 ||
    volume > 3
  ) {
    throw new Error(
      'Background music volume must be between 0 and 3.'
    );
  }

  return {
    storageKey,
    startTime,
    duration,
    volume,
    loop: music.loop === true
  };
}

// ============================================
// COMPLETE PAYLOAD VALIDATION
// ============================================

function validatePayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error(
      'Render payload is required.'
    );
  }

  const userId = validateUserId(payload.userId);

  if (
    !Array.isArray(payload.scenes) ||
    payload.scenes.length === 0 ||
    payload.scenes.length > MAX_SCENES
  ) {
    throw new Error(
      `A render must contain between 1 and ${MAX_SCENES} scenes.`
    );
  }

  const scenes = payload.scenes.map(
    (scene, index) =>
      validateAndNormalizeScene(
        scene,
        index,
        userId
      )
  );

  const totalDuration = scenes.reduce(
    (total, scene) => total + scene.duration,
    0
  );

  if (totalDuration > MAX_TOTAL_DURATION) {
    throw new Error(
      `Final video cannot exceed ${MAX_TOTAL_DURATION} seconds.`
    );
  }

  const aspectRatio = payload.aspectRatio || '16:9';

  if (!ASPECT_RATIOS[aspectRatio]) {
    throw new Error(
      'Unsupported video aspect ratio.'
    );
  }

  const backgroundMusic = normalizeBackgroundMusic(
    payload.backgroundMusic,
    totalDuration,
    userId
  );

  return {
    userId,
    scenes,
    totalDuration,
    aspectRatio,
    resolution: payload.resolution || '720p',
    backgroundMusic,
    options: payload.options || {}
  };
}

function getAspectRatio(aspectRatio) {
  return ASPECT_RATIOS[aspectRatio] ||
    ASPECT_RATIOS['16:9'];
}

// ============================================
// SCENE RENDERING
// ============================================

async function normalizeScene(
  scene,
  sceneIndex,
  directory,
  userId,
  dimensions
) {
  const videoPath = path.join(
    directory,
    `scene-${sceneIndex}-source.mp4`
  );

  const outputPath = path.join(
    directory,
    `scene-${sceneIndex}-normalized.mp4`
  );

  await downloadStorageFile(
    scene.videoStorageKey,
    videoPath,
    userId,
    `Scene ${sceneIndex} video`
  );

  const videoInfo = await probeMedia(videoPath);

  const hasVideo = (
    videoInfo.streams || []
  ).some(
    (stream) => stream.codec_type === 'video'
  );

  if (!hasVideo) {
    throw new Error(
      `Scene ${sceneIndex} source does not contain video.`
    );
  }

  const hasAudio = (
    videoInfo.streams || []
  ).some(
    (stream) => stream.codec_type === 'audio'
  );

  const audioPaths = [];

  for (
    let i = 0;
    i < scene.audioTracks.length;
    i += 1
  ) {
    const track = scene.audioTracks[i];

    const audioPath = path.join(
      directory,
      `scene-${sceneIndex}-audio-${i}.bin`
    );

    await downloadStorageFile(
      track.storageKey,
      audioPath,
      userId,
      `Scene ${sceneIndex} audio track ${i + 1}`
    );

    audioPaths.push(audioPath);
  }

  const args = [
    '-y',
    '-i',
    videoPath
  ];

  for (const audioPath of audioPaths) {
    args.push('-i', audioPath);
  }

  const filters = [];

  filters.push(
    `[0:v:0]trim=duration=${scene.duration},` +
    'setpts=PTS-STARTPTS,' +
    `scale=${dimensions.width}:${dimensions.height}:force_original_aspect_ratio=decrease,` +
    `pad=${dimensions.width}:${dimensions.height}:(ow-iw)/2:(oh-ih)/2,` +
    'setsar=1,' +
    `fps=${FRAME_RATE},` +
    'format=yuv420p[vout]'
  );

  if (hasAudio) {
    filters.push(
      `[0:a:0]aresample=${AUDIO_SAMPLE_RATE},` +
      'aformat=sample_fmts=fltp:channel_layouts=stereo,' +
      'asetpts=PTS-STARTPTS,' +
      `apad,atrim=duration=${scene.duration}[baseaudio]`
    );
  } else {
    filters.push(
      `anullsrc=r=${AUDIO_SAMPLE_RATE}:cl=stereo,` +
      `atrim=duration=${scene.duration}[baseaudio]`
    );
  }

  const audioLabels = ['[baseaudio]'];

  for (
    let i = 0;
    i < scene.audioTracks.length;
    i += 1
  ) {
    const track = scene.audioTracks[i];
    const inputIndex = i + 1;
    const outputLabel = `dialogue${i}`;

    const delayMs = Math.round(
      track.startTime * 1000
    );

    filters.push(
      `[${inputIndex}:a:0]` +
      `atrim=duration=${track.duration},` +
      'asetpts=PTS-STARTPTS,' +
      `aresample=${AUDIO_SAMPLE_RATE},` +
      'aformat=sample_fmts=fltp:channel_layouts=stereo,' +
      `volume=${track.volume},` +
      `adelay=${delayMs}:all=1` +
      `[${outputLabel}]`
    );

    audioLabels.push(
      `[${outputLabel}]`
    );
  }

  filters.push(
    `${audioLabels.join('')}` +
    `amix=inputs=${audioLabels.length}:duration=longest:dropout_transition=0:normalize=0,` +
    `atrim=duration=${scene.duration},` +
    `asetpts=PTS-STARTPTS[aout]`
  );

  args.push(
    '-filter_complex',
    filters.join(';'),

    '-map',
    '[vout]',

    '-map',
    '[aout]',

    '-t',
    String(scene.duration),

    '-r',
    String(FRAME_RATE),

    '-c:v',
    'libx264',

    '-preset',
    'veryfast',

    '-crf',
    '23',

    '-pix_fmt',
    'yuv420p',

    '-c:a',
    'aac',

    '-b:a',
    '192k',

    '-ar',
    String(AUDIO_SAMPLE_RATE),

    '-ac',
    '2',

    '-movflags',
    '+faststart',

    outputPath
  );

  await runCommand(
    'ffmpeg',
    args
  );

  return outputPath;
}

// ============================================
// CONCATENATE SCENES
// ============================================

function escapeConcatPath(filePath) {
  return filePath
    .replace(/\\/g, '/')
    .replace(/'/g, "'\\''");
}

async function concatenateScenes(
  sceneFiles,
  directory,
  outputPath
) {
  const listPath = path.join(
    directory,
    'scenes.txt'
  );

  const contents = sceneFiles
    .map(
      (file) =>
        `file '${escapeConcatPath(file)}'`
    )
    .join('\n');

  await fs.writeFile(
    listPath,
    contents,
    'utf8'
  );

  await runCommand('ffmpeg', [
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    listPath,
    '-c',
    'copy',
    '-movflags',
    '+faststart',
    outputPath
  ]);

  return outputPath;
}

// ============================================
// BACKGROUND MUSIC MIXING
// ============================================

async function mixBackgroundMusic(
  inputVideo,
  music,
  totalDuration,
  directory,
  userId,
  outputPath
) {
  if (!music) {
    return inputVideo;
  }

  const musicPath = path.join(
    directory,
    'background-music.bin'
  );

  await downloadStorageFile(
    music.storageKey,
    musicPath,
    userId,
    'Background music'
  );

  const musicInfo = await probeMedia(musicPath);

  const hasAudio = (
    musicInfo.streams || []
  ).some(
    (stream) => stream.codec_type === 'audio'
  );

  if (!hasAudio) {
    throw new Error(
      'Background music file contains no audio stream.'
    );
  }

  const args = [
    '-y',
    '-i',
    inputVideo
  ];

  if (music.loop) {
    args.push(
      '-stream_loop',
      '-1'
    );
  }

  args.push(
    '-i',
    musicPath
  );

  const delayMs = Math.round(
    music.startTime * 1000
  );

  const filter = [
    `[1:a:0]aresample=${AUDIO_SAMPLE_RATE},`,
    'aformat=sample_fmts=fltp:channel_layouts=stereo,',
    `atrim=duration=${music.duration},`,
    'asetpts=PTS-STARTPTS,',
    `volume=${music.volume},`,
    `adelay=${delayMs}:all=1[bgmusic];`,
    '[0:a:0][bgmusic]',
    'amix=inputs=2:duration=first:dropout_transition=0:normalize=0,',
    `atrim=duration=${totalDuration},`,
    'asetpts=PTS-STARTPTS[aout]'
  ].join('');

  args.push(
    '-filter_complex',
    filter,

    '-map',
    '0:v:0',

    '-map',
    '[aout]',

    '-c:v',
    'copy',

    '-c:a',
    'aac',

    '-b:a',
    '192k',

    '-ar',
    String(AUDIO_SAMPLE_RATE),

    '-ac',
    '2',

    '-t',
    String(totalDuration),

    '-movflags',
    '+faststart',

    outputPath
  );

  await runCommand(
    'ffmpeg',
    args
  );

  return outputPath;
}

// ============================================
// MAIN RENDER FUNCTION
// ============================================

async function renderVideo(
  payload,
  options = {}
) {
  const specification = validatePayload(payload);

  const taskId = options.taskId || crypto.randomUUID();

  validateTaskId(taskId);

  const {
    userId,
    scenes,
    totalDuration,
    aspectRatio,
    backgroundMusic
  } = specification;

  const dimensions = getAspectRatio(aspectRatio);

  const directory = await fs.mkdtemp(
    path.join(
      os.tmpdir(),
      'flow-render-'
    )
  );

  const reportProgress = async (progress) => {
    if (typeof options.onProgress === 'function') {
      await options.onProgress(
        Math.max(
          1,
          Math.min(
            MAX_PROGRESS,
            Math.round(progress)
          )
        )
      );
    }
  };

  try {
    await reportProgress(2);

    const sceneFiles = [];

    for (
      let i = 0;
      i < scenes.length;
      i += 1
    ) {
      const scene = scenes[i];

      const sceneFile = await normalizeScene(
        scene,
        i + 1,
        directory,
        userId,
        dimensions
      );

      sceneFiles.push(sceneFile);

      const progress =
        5 + ((i + 1) / scenes.length) * 65;

      await reportProgress(progress);
    }

    const concatenatedPath = path.join(
      directory,
      'concatenated.mp4'
    );

    await concatenateScenes(
      sceneFiles,
      directory,
      concatenatedPath
    );

    await reportProgress(75);

    const finalPath = path.join(
      directory,
      'final.mp4'
    );

    let renderedPath = concatenatedPath;

    if (backgroundMusic) {
      renderedPath = await mixBackgroundMusic(
        concatenatedPath,
        backgroundMusic,
        totalDuration,
        directory,
        userId,
        finalPath
      );
    }

    await reportProgress(88);

    const finalInfo = await probeMedia(
      renderedPath
    );

    const finalVideoStream = (
      finalInfo.streams || []
    ).find(
      (stream) => stream.codec_type === 'video'
    );

    if (!finalVideoStream) {
      throw new Error(
        'Final output does not contain a video stream.'
      );
    }

    const duration = Number(
      finalInfo.format &&
      finalInfo.format.duration
    );

    if (
      Number.isFinite(duration) &&
      duration > MAX_TOTAL_DURATION + 0.1
    ) {
      throw new Error(
        'Rendered video exceeded the 30-second limit.'
      );
    }

    await reportProgress(93);

    const uploaded = await uploadRenderedVideo(
      renderedPath,
      userId,
      taskId
    );

    await reportProgress(99);

    return {
      success: true,
      taskId,
      storageKey: uploaded.storageKey,
      contentType: uploaded.contentType,
      size: uploaded.size,
      fileName: uploaded.fileName,
      duration: Number.isFinite(duration)
        ? duration
        : totalDuration,
      aspectRatio
    };
  } finally {
    await fs.rm(directory, {
      recursive: true,
      force: true
    }).catch(() => {});
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  renderVideo,
  validatePayload,
  getAspectRatio
};
