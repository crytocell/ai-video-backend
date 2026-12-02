
'use strict';

const {
  MAX_FILE_SIZE,
  validateFile,
  uploadMedia,
  getMedia,
  deleteMedia
} = require('../config/storage');

// ============================================
// VALIDATION HELPERS
// ============================================

function validateUserId(userId) {
  if (
    !userId ||
    typeof userId !== 'string' ||
    !userId.trim()
  ) {
    throw new Error('A valid user ID is required.');
  }
}

function validateStorageKey(userId, key) {
  validateUserId(userId);

  if (!key || typeof key !== 'string') {
    throw new Error('A valid storage key is required.');
  }

  const prefix = `${userId}/`;

  if (
    !key.startsWith(prefix) ||
    key.includes('..') ||
    key.includes('\\')
  ) {
    const error = new Error(
      'You do not have permission to access this file.'
    );

    error.statusCode = 403;
    throw error;
  }
}

// ============================================
// SAVE MEDIA
// ============================================

async function saveMedia(input = {}) {
  const {
    userId,
    projectId,
    category,
    fileName,
    contentType,
    buffer,
    storageKey
  } = input;

  validateUserId(userId);

  if (!category || typeof category !== 'string') {
    throw new Error('A media category is required.');
  }

  if (!fileName || typeof fileName !== 'string') {
    throw new Error('A file name is required.');
  }

  if (!contentType || typeof contentType !== 'string') {
    throw new Error('A content type is required.');
  }

  if (!Buffer.isBuffer(buffer)) {
    throw new Error('Media data must be a Buffer.');
  }

  if (buffer.length === 0) {
    throw new Error('Cannot save an empty file.');
  }

  if (buffer.length > MAX_FILE_SIZE) {
    throw new Error('Media exceeds the maximum file size.');
  }

  validateFile({
    buffer,
    contentType
  });

  if (storageKey) {
    validateStorageKey(userId, storageKey);
  }

  const uploaded = await uploadMedia({
    userId,
    category,
    fileName,
    contentType,
    buffer,
    storageKey,
    metadata: {
      projectId: projectId || null
    }
  });

  if (!uploaded || !uploaded.key) {
    throw new Error('Media storage did not return a storage key.');
  }

  return {
    success: true,
    key: uploaded.key,
    size: uploaded.size || buffer.length,
    contentType: uploaded.contentType || contentType,
    existing: Boolean(uploaded.existing)
  };
}

// ============================================
// RETRIEVE MEDIA
// ============================================

async function retrieveMedia(input = {}) {
  const {
    userId,
    key,
    storageKey
  } = input;

  const mediaKey = key || storageKey;

  validateStorageKey(userId, mediaKey);

  const result = await getMedia(mediaKey);

  if (!result || !Buffer.isBuffer(result.buffer)) {
    const error = new Error('Media file was not found.');
    error.statusCode = 404;
    throw error;
  }

  return {
    buffer: result.buffer,
    metadata: result.metadata || {}
  };
}

// ============================================
// REMOVE MEDIA
// ============================================

async function removeMedia(input = {}) {
  const {
    userId,
    key,
    storageKey
  } = input;

  const mediaKey = key || storageKey;

  validateStorageKey(userId, mediaKey);

  const existing = await getMedia(mediaKey);

  if (!existing) {
    const error = new Error('Media file was not found.');
    error.statusCode = 404;
    throw error;
  }

  await deleteMedia(mediaKey);

  return {
    success: true,
    key: mediaKey
  };
}

// ============================================
// SAVE GENERATED VIDEO
// ============================================

async function saveGeneratedVideo(input = {}) {
  return saveMedia({
    ...input,
    category: 'videos',
    fileName: input.fileName || 'generated-video.mp4',
    contentType: input.contentType || 'video/mp4'
  });
}

// ============================================
// SAVE CHARACTER IMAGE
// ============================================

async function saveCharacterImage(input = {}) {
  return saveMedia({
    ...input,
    category: 'characters',
    fileName: input.fileName || 'character-reference.png',
    contentType: input.contentType || 'image/png'
  });
}

// ============================================
// SAVE GENERATED AUDIO
// ============================================

async function saveAudio(input = {}) {
  return saveMedia({
    ...input,
    category: 'audio',
    fileName: input.fileName || 'generated-audio.wav',
    contentType: input.contentType || 'audio/wav'
  });
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  saveMedia,
  retrieveMedia,
  removeMedia,
  saveGeneratedVideo,
  saveCharacterImage,
  saveAudio
};
