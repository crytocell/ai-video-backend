
'use strict';

const lipSync = require('../services/lipSync');
const mediaService = require('../services/mediaService');
const assetService = require('../services/assetService');

// ============================================
// HELPERS
// ============================================

function getInputKey(payload, possibleKeys) {
  for (const key of possibleKeys) {
    const value = payload[key];

    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }

  return null;
}

function getContentType(media, fallback) {
  const metadata = media && media.metadata
    ? media.metadata
    : {};

  return (
    metadata.contentType ||
    metadata.mimeType ||
    fallback ||
    null
  );
}

// ============================================
// PROCESS LIP-SYNC JOB
// ============================================

async function processLipSyncJob({
  userId,
  jobId,
  projectId,
  sceneId,
  inputPayload = {}
} = {}) {
  if (!userId) {
    throw new Error('User ID is required for lip-sync processing.');
  }

  if (!jobId) {
    throw new Error('Job ID is required for lip-sync processing.');
  }

  const videoStorageKey = getInputKey(
    inputPayload,
    [
      'videoStorageKey',
      'videoKey',
      'sourceVideoKey'
    ]
  );

  const audioStorageKey = getInputKey(
    inputPayload,
    [
      'audioStorageKey',
      'audioKey',
      'sourceAudioKey'
    ]
  );

  if (!videoStorageKey) {
    throw new Error('Source video storage key is required.');
  }

  if (!audioStorageKey) {
    throw new Error('Source audio storage key is required.');
  }

  if (
    typeof inputPayload.characterId !== 'string' ||
    !inputPayload.characterId.trim()
  ) {
    throw new Error('Character ID is required.');
  }

  // Retrieve source video.
  const sourceVideo = await mediaService.retrieveMedia({
    userId,
    key: videoStorageKey
  });

  if (!sourceVideo || !Buffer.isBuffer(sourceVideo.buffer)) {
    throw new Error('Unable to retrieve the source video.');
  }

  // Retrieve source audio.
  const sourceAudio = await mediaService.retrieveMedia({
    userId,
    key: audioStorageKey
  });

  if (!sourceAudio || !Buffer.isBuffer(sourceAudio.buffer)) {
    throw new Error('Unable to retrieve the source audio.');
  }

  const videoContentType = getContentType(
    sourceVideo,
    inputPayload.videoContentType
  );

  const audioContentType = getContentType(
    sourceAudio,
    inputPayload.audioContentType
  );

  if (!videoContentType || !audioContentType) {
    throw new Error('Source media content types could not be determined.');
  }

  // Synchronize the character's mouth with the dialogue.
  const result = await lipSync.synchronizeDialogue({
    video: {
      buffer: sourceVideo.buffer,
      contentType: videoContentType
    },
    audio: {
      buffer: sourceAudio.buffer,
      contentType: audioContentType
    },
    characterId: inputPayload.characterId.trim(),
    enhanceFace: inputPayload.enhanceFace === true
  });

  if (
    !result ||
    !Buffer.isBuffer(result.video) ||
    result.video.length === 0
  ) {
    throw new Error('Lip-sync processing returned an invalid video.');
  }

  // Save the generated video.
  const fileName = `lipsync-${jobId}.mp4`;

  const saved = await mediaService.saveGeneratedVideo({
    userId,
    fileName,
    contentType: result.contentType,
    buffer: result.video
  });

  if (!saved || !saved.success || !saved.key) {
    throw new Error('Unable to save the generated lip-sync video.');
  }

  // Register the generated video in the assets table.
  const asset = await assetService.createGeneratedAsset({
    userId,
    projectId,
    sceneId,
    jobId,
    characterId: inputPayload.characterId.trim(),
    type: 'video',
    name: fileName,
    storageKey: saved.key,
    contentType: saved.contentType || result.contentType,
    fileSize: saved.size || result.video.length,
    provider: result.provider || 'lipsync-worker'
  });

  return {
    success: true,
    jobId,
    userId,
    projectId,
    sceneId,
    characterId: inputPayload.characterId.trim(),
    storageKey: saved.key,
    contentType: saved.contentType || result.contentType,
    fileSize: saved.size || result.video.length,
    asset
  };
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  processLipSyncJob
};
