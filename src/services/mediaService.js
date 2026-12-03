
'use strict';

const storage = require('../config/storage');

const ALLOWED_CATEGORIES = Object.freeze([
  'videos',
  'images',
  'audio',
  'characters',
  'thumbnails',
  'exports'
]);

function validateUserId(userId) {
  if (
    typeof userId !== 'string' ||
    !userId.trim() ||
    userId.includes('/') ||
    userId.includes('\\')
  ) {
    throw new Error('A valid user ID is required.');
  }
}

function validateCategory(category) {
  if (!ALLOWED_CATEGORIES.includes(category)) {
    throw new Error('Invalid media category.');
  }
}

function validateBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('A valid, non-empty media buffer is required.');
  }
}

async function saveMedia({
  userId,
  category,
  fileName,
  contentType,
  buffer
}) {
  validateUserId(userId);
  validateCategory(category);
  validateBuffer(buffer);

  if (
    typeof fileName !== 'string' ||
    !fileName.trim()
  ) {
    throw new Error('A file name is required.');
  }

  if (
    typeof contentType !== 'string' ||
    !contentType.trim()
  ) {
    throw new Error('A content type is required.');
  }

  // Use the storage module as the single source of truth
  // for supported file types and maximum file size.
  storage.validateFile(contentType, buffer.length);

  const saved = await storage.uploadMedia({
    userId,
    category,
    fileName,
    contentType,
    buffer
  });

  if (!saved || !saved.key) {
    throw new Error('Media storage did not return a storage key.');
  }

  return {
    success: true,
    key: saved.key,
    size: saved.size,
    contentType: saved.contentType
  };
}

async function retrieveMedia({
  userId,
  key,
  storageKey
}) {
  validateUserId(userId);

  const mediaKey = key || storageKey;

  if (
    typeof mediaKey !== 'string' ||
    !mediaKey.trim()
  ) {
    throw new Error('A storage key is required.');
  }

  // Prevent one user from accessing another user's files.
  const expectedPrefix = `${userId}/`;

  if (!mediaKey.startsWith(expectedPrefix)) {
    throw new Error('You are not authorized to access this media.');
  }

  const media = await storage.getMedia(mediaKey);

  if (!media) {
    return null;
  }

  return {
    buffer: media.buffer,
    metadata: media.metadata || {}
  };
}

async function removeMedia({
  userId,
  key,
  storageKey
}) {
  validateUserId(userId);

  const mediaKey = key || storageKey;

  if (
    typeof mediaKey !== 'string' ||
    !mediaKey.startsWith(`${userId}/`)
  ) {
    throw new Error('Invalid or unauthorized media key.');
  }

  const deleted = await storage.deleteMedia(mediaKey);

  return {
    success: Boolean(deleted)
  };
}

async function saveGeneratedVideo({
  userId,
  fileName,
  contentType = 'video/mp4',
  buffer
}) {
  return saveMedia({
    userId,
    category: 'videos',
    fileName,
    contentType,
    buffer
  });
}

async function saveCharacterImage({
  userId,
  fileName,
  contentType = 'image/png',
  buffer
}) {
  return saveMedia({
    userId,
    category: 'characters',
    fileName,
    contentType,
    buffer
  });
}

async function saveAudio({
  userId,
  fileName,
  contentType = 'audio/wav',
  buffer
}) {
  return saveMedia({
    userId,
    category: 'audio',
    fileName,
    contentType,
    buffer
  });
}

module.exports = {
  ALLOWED_CATEGORIES,
  saveMedia,
  retrieveMedia,
  removeMedia,
  saveGeneratedVideo,
  saveCharacterImage,
  saveAudio
};
