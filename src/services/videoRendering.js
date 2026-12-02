
const renderWorker = require('../providers/video/renderWorker');

const MAX_TOTAL_DURATION = 30;
const MAX_SCENES = 10;
const MAX_AUDIO_TRACKS = 100;

const ALLOWED_ASPECT_RATIOS = [
  '16:9',
  '9:16',
  '1:1'
];

const ALLOWED_VIDEO_FORMATS = [
  'mp4'
];

function requiredString(value, field, maxLength = 200) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field} is required.`);
  }

  const result = value.trim();

  if (result.length > maxLength) {
    throw new Error(`${field} is too long.`);
  }

  return result;
}

function validateStorageKey(value, field) {
  const key = requiredString(value, field, 500);

  // Storage keys are identifiers, not paths or URLs.
  if (
    key.startsWith('/') ||
    key.includes('..') ||
    key.includes('\\') ||
    key.includes('://')
  ) {
    throw new Error(`${field} is invalid.`);
  }

  return key;
}

function normalizeScene(scene, index) {
  if (!scene || typeof scene !== 'object') {
    throw new Error(`Scene ${index + 1} is invalid.`);
  }

  const duration = Number(scene.duration);

  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > 30
  ) {
    throw new Error(`Scene ${index + 1} has an invalid duration.`);
  }

  return {
    sceneId: requiredString(
      String(scene.sceneId || ''),
      `Scene ${index + 1} ID`
    ),
    storageKey: validateStorageKey(
      scene.storageKey,
      `Scene ${index + 1} storage key`
    ),
    duration,
    order: index + 1
  };
}

function normalizeAudioTrack(track, index) {
  if (!track || typeof track !== 'object') {
    throw new Error(`Audio track ${index + 1} is invalid.`);
  }

  const startTime = Number(track.startTime || 0);
  const volume = Number(track.volume ?? 1);

  if (!Number.isFinite(startTime) || startTime < 0) {
    throw new Error(`Audio track ${index + 1} has an invalid start time.`);
  }

  if (!Number.isFinite(volume) || volume < 0 || volume > 2) {
    throw new Error(`Audio track ${index + 1} has an invalid volume.`);
  }

  const type = track.type || 'dialogue';

  if (!['dialogue', 'music', 'sound_effect'].includes(type)) {
    throw new Error(`Audio track ${index + 1} has an unsupported type.`);
  }

  return {
    trackId: String(track.trackId || `audio-${index + 1}`),
    storageKey: validateStorageKey(
      track.storageKey,
      `Audio track ${index + 1} storage key`
    ),
    type,
    startTime,
    volume
  };
}

function buildRenderSpecification(input) {
  if (!input || typeof input !== 'object') {
    throw new Error('Render settings are required.');
  }

  if (!Array.isArray(input.scenes) || !input.scenes.length) {
    throw new Error('At least one video scene is required.');
  }

  if (input.scenes.length > MAX_SCENES) {
    throw new Error(`A maximum of ${MAX_SCENES} scenes is supported.`);
  }

  const scenes = input.scenes.map(normalizeScene);

  const totalDuration = scenes.reduce(
    (total, scene) => total + scene.duration,
    0
  );

  if (totalDuration > MAX_TOTAL_DURATION) {
    throw new Error('The finished video cannot exceed 30 seconds.');
  }

  const aspectRatio = input.aspectRatio || '16:9';

  if (!ALLOWED_ASPECT_RATIOS.includes(aspectRatio)) {
    throw new Error('Unsupported video aspect ratio.');
  }

  const audioTracks = input.audioTracks || [];

  if (!Array.isArray(audioTracks) || audioTracks.length > MAX_AUDIO_TRACKS) {
    throw new Error('Invalid audio track list.');
  }

  const normalizedAudio = audioTracks.map(normalizeAudioTrack);

  for (const track of normalizedAudio) {
    if (track.startTime >= totalDuration) {
      throw new Error('An audio track starts after the video ends.');
    }
  }

  const format = input.format || 'mp4';

  if (!ALLOWED_VIDEO_FORMATS.includes(format)) {
    throw new Error('Unsupported output format.');
  }

  return {
    projectId: requiredString(input.projectId, 'Project ID'),
    userId: requiredString(input.userId, 'User ID'),
    scenes,
    audioTracks: normalizedAudio,
    aspectRatio,
    format,
    totalDuration,
    options: {
      subtitles: input.subtitles === true,
      transition: input.transition || 'cut',
      resolution: input.resolution || '720p'
    }
  };
}

async function createRenderJob(input) {
  const specification = buildRenderSpecification(input);

  const result = await renderWorker.submitRender(specification);

  if (!result || !result.taskId) {
    throw new Error('Render worker did not return a task ID.');
  }

  return {
    success: true,
    status: result.status || 'Queued',
    taskId: result.taskId,
    projectId: specification.projectId,
    totalDuration: specification.totalDuration,
    format: specification.format,
    aspectRatio: specification.aspectRatio
  };
}

async function getRenderStatus(taskId) {
  const id = requiredString(taskId, 'Render task ID');

  return renderWorker.getRenderStatus(id);
}

module.exports = {
  buildRenderSpecification,
  createRenderJob,
  getRenderStatus
};
