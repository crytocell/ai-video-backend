
'use strict';

const lipsyncProvider = require('../providers/lipsync/lipsyncProvider');

const ALLOWED_VIDEO_TYPES = [
  'video/mp4',
  'video/webm'
];

const ALLOWED_AUDIO_TYPES = [
  'audio/wav',
  'audio/mpeg'
];

function validateMedia(media, name, allowedTypes) {
  if (!media || !Buffer.isBuffer(media.buffer)) {
    throw new Error(`${name} must contain a valid Buffer.`);
  }

  if (!allowedTypes.includes(media.contentType)) {
    throw new Error(`Unsupported ${name} content type.`);
  }

  if (media.buffer.length === 0) {
    throw new Error(`${name} cannot be empty.`);
  }
}

function validateInput(input = {}) {
  if (!input.characterId || typeof input.characterId !== 'string') {
    throw new Error('Character ID is required.');
  }

  validateMedia(
    input.video,
    'Video',
    ALLOWED_VIDEO_TYPES
  );

  validateMedia(
    input.audio,
    'Audio',
    ALLOWED_AUDIO_TYPES
  );

  return true;
}

async function synchronizeDialogue(input = {}) {
  validateInput(input);

  const {
    audio,
    video,
    characterId,
    enhanceFace = false
  } = input;

  const result = await lipsyncProvider.synchronize({
    audio: audio.buffer,
    audioContentType: audio.contentType,

    video: video.buffer,
    videoContentType: video.contentType,

    characterId,

    options: {
      enhanceFace: Boolean(enhanceFace),
      preserveIdentity: true
    }
  });

  if (!result || !Buffer.isBuffer(result.video)) {
    throw new Error('Lip-sync provider returned an invalid video.');
  }

  if (!ALLOWED_VIDEO_TYPES.includes(result.contentType)) {
    throw new Error('Lip-sync provider returned an unsupported video format.');
  }

  return {
    success: true,
    characterId,
    video: result.video,
    contentType: result.contentType,
    provider: result.provider || 'lipsync-worker'
  };
}

module.exports = {
  validateInput,
  synchronizeDialogue
};
