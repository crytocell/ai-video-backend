
'use strict';

const renderWorker = require('../providers/video/renderWorker');

const MAX_SCENES = 10;
const MAX_TOTAL_DURATION = 30;
const MAX_SCENE_DURATION = 8.5;
const MAX_AUDIO_TRACKS_PER_SCENE = 20;

const ALLOWED_ASPECT_RATIOS = [
  '16:9',
  '9:16',
  '1:1'
];

const ALLOWED_FORMATS = ['mp4'];

// ============================================
// HELPERS
// ============================================

function getStorageKey(item) {
  return (
    item.storageKey ||
    item.videoStorageKey ||
    item.videoKey ||
    item.outputStorageKey ||
    null
  );
}

function getSceneDuration(scene) {
  return Number(
    scene.duration ??
    scene.Duration ??
    0
  );
}

function getSceneNumber(scene, index) {
  return Number(
    scene.sceneNumber ??
    scene.number ??
    scene.SceneNumber ??
    index + 1
  );
}

function validateUserId(userId) {
  if (
    typeof userId !== 'string' ||
    !userId.trim() ||
    userId.length > 200 ||
    userId.includes('/') ||
    userId.includes('\\') ||
    userId.includes('\0')
  ) {
    throw new Error('Invalid render user ID.');
  }

  return userId.trim();
}

function validateStorageKey(key, label, userId) {
  if (
    typeof key !== 'string' ||
    !key.trim() ||
    key.startsWith('/') ||
    key.includes('..') ||
    key.includes('\\') ||
    key.includes('\0')
  ) {
    throw new Error(
      `${label} must contain a valid storage key.`
    );
  }

  if (!key.startsWith(`${userId}/`)) {
    throw new Error(
      `${label} does not belong to this user.`
    );
  }

  return key;
}

function validateScene(scene, index, userId) {
  if (
    !scene ||
    typeof scene !== 'object' ||
    Array.isArray(scene)
  ) {
    throw new Error(
      `Scene ${index + 1} is invalid.`
    );
  }

  const duration = getSceneDuration(scene);

  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > MAX_SCENE_DURATION
  ) {
    throw new Error(
      `Scene ${index + 1} must be between 0 and ${MAX_SCENE_DURATION} seconds.`
    );
  }

  const videoStorageKey = validateStorageKey(
    getStorageKey(scene),
    `Scene ${index + 1} video`,
    userId
  );

  const audioTracks = scene.audioTracks || [];

  if (!Array.isArray(audioTracks)) {
    throw new Error(
      `Scene ${index + 1} audioTracks must be an array.`
    );
  }

  if (audioTracks.length > MAX_AUDIO_TRACKS_PER_SCENE) {
    throw new Error(
      `Scene ${index + 1} cannot contain more than ${MAX_AUDIO_TRACKS_PER_SCENE} audio tracks.`
    );
  }

  const normalizedAudioTracks = audioTracks.map(
    (track, trackIndex) => {
      if (
        !track ||
        typeof track !== 'object' ||
        Array.isArray(track)
      ) {
        throw new Error(
          `Scene ${index + 1} audio track ${trackIndex + 1} is invalid.`
        );
      }

      const audioKey =
        track.storageKey ||
        track.audioStorageKey ||
        track.key;

      validateStorageKey(
        audioKey,
        `Scene ${index + 1} audio track ${trackIndex + 1}`,
        userId
      );

      return track;
    }
  );

  return {
    ...scene,
    sceneNumber: getSceneNumber(scene, index),
    duration,
    videoStorageKey,
    audioTracks: normalizedAudioTracks
  };
}

function validateBackgroundMusic(backgroundMusic, userId) {
  if (backgroundMusic == null) {
    return null;
  }

  if (
    typeof backgroundMusic !== 'object' ||
    Array.isArray(backgroundMusic)
  ) {
    throw new Error('Background music is invalid.');
  }

  const musicKey =
    backgroundMusic.storageKey ||
    backgroundMusic.audioStorageKey ||
    backgroundMusic.key;

  validateStorageKey(
    musicKey,
    'Background music',
    userId
  );

  return backgroundMusic;
}

// ============================================
// BUILD RENDER SPECIFICATION
// ============================================

function buildRenderSpecification(payload) {
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload)
  ) {
    throw new Error('Render payload is required.');
  }

  const jobId = payload.jobId;

  if (
    typeof jobId !== 'string' ||
    !jobId.trim()
  ) {
    throw new Error('Original Flow job ID is required.');
  }

  const userId = validateUserId(payload.userId);

  const scenes = payload.scenes;

  if (!Array.isArray(scenes) || scenes.length === 0) {
    throw new Error(
      'At least one video scene is required.'
    );
  }

  if (scenes.length > MAX_SCENES) {
    throw new Error(
      `A render cannot contain more than ${MAX_SCENES} scenes.`
    );
  }

  const normalizedScenes = scenes.map(
    (scene, index) => validateScene(scene, index, userId)
  );

  const totalDuration = normalizedScenes.reduce(
    (total, scene) => total + scene.duration,
    0
  );

  if (totalDuration > MAX_TOTAL_DURATION) {
    throw new Error(
      `Final video cannot exceed ${MAX_TOTAL_DURATION} seconds.`
    );
  }

  const aspectRatio =
    payload.aspectRatio ||
    payload.AspectRatio ||
    '16:9';

  if (!ALLOWED_ASPECT_RATIOS.includes(aspectRatio)) {
    throw new Error('Unsupported video aspect ratio.');
  }

  const format = String(
    payload.format || 'mp4'
  ).toLowerCase();

  if (!ALLOWED_FORMATS.includes(format)) {
    throw new Error('Only MP4 output is supported.');
  }

  const backgroundMusic = validateBackgroundMusic(
    payload.backgroundMusic,
    userId
  );

  return {
    jobId: jobId.trim(),
    projectId: payload.projectId || null,
    userId,

    format,
    aspectRatio,
    totalDuration,

    resolution: payload.resolution || '1080p',

    scenes: normalizedScenes.map((scene) => ({
      sceneNumber: scene.sceneNumber,
      duration: scene.duration,
      videoStorageKey: scene.videoStorageKey,

      audioTracks: scene.audioTracks.map((track) => ({
        storageKey:
          track.storageKey ||
          track.audioStorageKey ||
          track.key,

        startTime: Number(track.startTime) || 0,
        duration: Number(track.duration) || null,
        volume: Number.isFinite(Number(track.volume))
          ? Number(track.volume)
          : 1
      })),

      transition: scene.transition || 'cut'
    })),

    backgroundMusic,

    options: {
      subtitles: Boolean(payload.subtitles),
      normalizeAudio: payload.normalizeAudio !== false,
      removeSilence: Boolean(payload.removeSilence),
      ...payload.options
    }
  };
}

// ============================================
// CREATE RENDER JOB
// ============================================

async function createRenderJob(payload) {
  const specification =
    buildRenderSpecification(payload);

  const result = await renderWorker.submitRender(
    specification
  );

  if (!result || result.success === false) {
    throw new Error(
      result?.error ||
      result?.message ||
      'Unable to submit video render.'
    );
  }

  const taskId =
    result.taskId ||
    result.providerTaskId;

  if (!taskId) {
    throw new Error(
      'Render provider did not return a task ID.'
    );
  }

  return {
    success: true,
    pending: result.pending === true,
    reused: result.reused === true,
    status: result.status || 'Queued',

    taskId: String(taskId),
    providerTaskId: String(taskId),

    provider: result.provider || 'render-worker',

    projectId: specification.projectId,
    totalDuration: specification.totalDuration,
    format: specification.format,
    aspectRatio: specification.aspectRatio
  };
}

// ============================================
// GET RENDER STATUS
// ============================================

async function getRenderStatus(taskId) {
  if (!taskId) {
    throw new Error('Render task ID is required.');
  }

  return renderWorker.getRenderStatus(taskId);
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  buildRenderSpecification,
  createRenderJob,
  getRenderStatus
};
