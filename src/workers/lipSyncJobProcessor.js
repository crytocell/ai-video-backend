
'use strict';

const lipSync = require('../services/lipSync');
const mediaService = require('../services/mediaService');
const assetService = require('../services/assetService');

function getStorageKey(payload, names) {
  for (const name of names) {
    const value = payload[name];

    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }

  return null;
}

function getContentType(media, fallback) {
  return (
    media.metadata?.contentType ||
    media.metadata?.mimeType ||
    fallback ||
    null
  );
}

async function processLipSyncJob({
  userId,
  jobId,
  projectId,
  sceneId,
  inputPayload = {}
} = {}) {
  if (!userId) {
    throw new Error('User ID is required for lip-sync.');
  }

  if (!jobId) {
    throw new Error('Job ID is required for lip-sync.');
  }

  const videoStorageKey = getStorageKey(inputPayload, [
    'videoStorageKey',
    'videoKey',
    'sourceVideoKey'
  ]);

  const audioStorageKey = getStorageKey(inputPayload, [
    'audioStorageKey',
    'audioKey',
    'sourceAudioKey'
  ]);

  if (!videoStorageKey) {
    throw new Error('Video storage key is required for lip-sync.');
  }

  if (!audioStorageKey) {
    throw new Error('Audio storage key is required for lip-sync.');
  }

  const characterId = inputPayload.characterId;

  if (!characterId) {
    throw new Error('Character ID is required for lip-sync.');
  }

  const [videoMedia, audioMedia] = await Promise.all([
    mediaService.retrieveMedia({
      userId,
      key: videoStorageKey
    }),
    mediaService.retrieveMedia({
      userId,
      key: audioStorageKey
    })
  ]);

  if (
    !videoMedia ||
    !Buffer.isBuffer(videoMedia.buffer)
  ) {
    throw new Error('Unable to retrieve the source video.');
  }

  if (
    !audioMedia ||
    !Buffer.isBuffer(audioMedia.buffer)
  ) {
    throw new Error('Unable to retrieve the source audio.');
  }

  const videoContentType = getContentType(
    videoMedia,
    inputPayload.videoContentType
  );

  const audioContentType = getContentType(
    audioMedia,
    inputPayload.audioContentType
  );

  if (!videoContentType || !audioContentType) {
    throw new Error(
      'Source video and audio content types are required.'
    );
  }

  const result = await lipSync.synchronizeDialogue({
    video: {
      buffer: videoMedia.buffer,
      contentType: videoContentType
    },
    audio: {
      buffer: audioMedia.buffer,
      contentType: audioContentType
    },
    characterId,
    enhanceFace: inputPayload.enhanceFace === true
  });

  if (
    !result ||
    !Buffer.isBuffer(result.video)
  ) {
    throw new Error('Lip-sync did not return a valid video.');
  }

  const fileName = `lipsync-${jobId}.mp4`;

  const saved = await mediaService.saveGeneratedVideo({
    userId,
    fileName,
    contentType: result.contentType,
    buffer: result.video
  });

  if (!saved || !saved.key) {
    throw new Error('Unable to save the lip-sync video.');
  }

  const asset = await assetService.createGeneratedAsset({
    userId,
    projectId: projectId || null,
    sceneId: sceneId || null,
    jobId,
    characterId,
    type: 'video',
    name: fileName,
    storageKey: saved.key,
    contentType: result.contentType,
    fileSize: saved.size,
    provider: result.provider || 'lipsync-worker'
  });

  return {
    success: true,
    jobId,
    characterId,
    videoAsset: asset
  };
}

module.exports = {
  processLipSyncJob
};