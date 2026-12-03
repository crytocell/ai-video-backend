
'use strict';

const renderWorker = require('../providers/video/renderWorker');

const MAX_SCENES = 10;
const MAX_TOTAL_DURATION = 30;
const MAX_SCENE_DURATION = 8.5;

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

function validateStorageKey(key, label) {
  if (
    typeof key !== 'string' ||
    !key.trim() ||
    key.startsWith('/') ||
    key.includes('..')
  ) {
    throw new Error(
      `${label} must contain a valid storage key.`
    );
  }
}

function validateScene(scene, index) {
  if (!scene || typeof scene !== 'object') {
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

  const videoStorageKey = getStorageKey(scene);

  validateStorageKey(
    videoStorageKey,
    `Scene ${index + 1} video`
  );

  const audioTracks = scene.audioTracks || [];

  if (!Array.isArray(audioTracks)) {
    throw new Error(
      `Scene ${index + 1} audioTracks must be an array.`
    );
  }

  for (let i = 0; i < audioTracks.length; i += 1) {
    const track = audioTracks[i];

    if (!track || typeof track !== 'object') {
      throw new Error(
        `Scene ${index + 1} audio track ${i + 1} is invalid.`
      );
    }

    const audioKey =
      track.storageKey ||
      track.audioStorageKey ||
      track.key;

    validateStorageKey(
      audioKey,
      `Scene ${index + 1} audio track ${i + 1}`
    );
  }

  return {
    ...scene,
    sceneNumber: getSceneNumber(scene, index),
    duration,
    videoStorageKey,
    audioTracks
  };
}

// ============================================
// BUILD RENDER SPECIFICATION
// ============================================

function buildRenderSpecification(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Render payload is required.');
  }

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
    validateScene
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

  return {
    projectId: payload.projectId || null,
    userId: payload.userId || null,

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

    backgroundMusic: payload.backgroundMusic || null,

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
    pending: true,
    status: result.status || 'queued',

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
