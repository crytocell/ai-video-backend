
'use strict';

const {
  MAX_FILE_SIZE,
  validateFile,
  uploadMedia,
  getMedia,
  deleteMedia
} = require('../config/storage');

const ALLOWED_CATEGORIES = [
  'videos',
  'images',
  'audio',
  'characters',
  'thumbnails',
  'exports'
];

const ALLOWED_CONTENT_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'image/jpeg',
  'image/png',
  'image/webp',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/mp3',
  'audio/ogg',
  'audio/mp4'
];

// ============================================
// VALIDATION
// ============================================

function validateUserId(userId) {
  if (
    typeof userId !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,150}$/.test(userId)
  ) {
    throw new Error('Invalid user ID.');
  }
}

function validateCategory(category) {
  if (!ALLOWED_CATEGORIES.includes(category)) {
    throw new Error('Invalid media category.');
  }
}

function sanitizeFileName(fileName) {
  if (
    typeof fileName !== 'string' ||
    !fileName.trim()
  ) {
    throw new Error('File name is required.');
  }

  const safeName = fileName
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 180);

  if (!safeName || safeName === '.' || safeName === '..') {
    throw new Error('Invalid file name.');
  }

  return safeName;
}

function validateStorageKey(userId, key) {
  validateUserId(userId);

  if (
    typeof key !== 'string' ||
    !key.trim() ||
    key.length > 500 ||
    key.startsWith('/') ||
    key.includes('..') ||
    key.includes('\\') ||
    key.includes('://') ||
    !key.startsWith(`${userId}/`)
  ) {
    throw new Error('Invalid or unauthorized storage key.');
  }

  return key;
}

function validateContentType(contentType) {
  if (!ALLOWED_CONTENT_TYPES.includes(contentType)) {
    throw new Error('Unsupported media content type.');
  }
}

function validateBuffer(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new Error('Media must be supplied as a Buffer.');
  }

  if (buffer.length === 0) {
    throw new Error('Media file is empty.');
  }

  if (buffer.length > MAX_FILE_SIZE) {
    throw new Error('Media file exceeds the maximum allowed size.');
  }
}

// ============================================
// SAVE MEDIA
// ============================================

async function saveMedia(input = {}) {
  const {
    userId,
    projectId = null,
    category,
    fileName,
    contentType,
    buffer,
    storageKey
  } = input;

  validateUserId(userId);
  validateCategory(category);

  const safeFileName = sanitizeFileName(fileName);

  validateContentType(contentType);
  validateBuffer(buffer);

  // Validate media using the storage configuration.
  const fileValidation = await validateFile({
    userId,
    category,
    fileName: safeFileName,
    contentType,
    buffer
  });

  if (fileValidation === false) {
    throw new Error('Media file validation failed.');
  }

  let finalKey = null;

  if (storageKey) {
    finalKey = validateStorageKey(userId, storageKey);
  }

  const result = await uploadMedia({
    userId,
    projectId,
    category,
    fileName: safeFileName,
    contentType,
    buffer,
    storageKey: finalKey || undefined
  });

  if (!result || result.success === false || !result.key) {
    throw new Error(
      result?.message || 'Unable to save media.'
    );
  }

  return {
    success: true,
    key: result.key,
    size: result.size || buffer.length,
    contentType: result.contentType || contentType,
    existing: Boolean(result.existing)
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

  validateUserId(userId);

  const finalKey = validateStorageKey(
    userId,
    key || storageKey
  );

  const result = await getMedia(finalKey);

  if (!result) {
    const error = new Error('Media file not found.');
    error.statusCode = 404;
    throw error;
  }

  const buffer = Buffer.isBuffer(result)
    ? result
    : result.buffer;

  if (!Buffer.isBuffer(buffer)) {
    throw new Error('Stored media returned invalid data.');
  }

  return {
    buffer,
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

  validateUserId(userId);

  const finalKey = validateStorageKey(
    userId,
    key || storageKey
  );

  const result = await deleteMedia(finalKey);

  if (result === false) {
    throw new Error('Unable to delete media.');
  }

  return {
    success: true,
    key: finalKey
  };
}

// ============================================
// GENERATED VIDEO
// ============================================

async function saveGeneratedVideo(input = {}) {
  return saveMedia({
    ...input,
    category: 'videos',
    contentType: input.contentType || 'video/mp4',
    fileName: input.fileName || 'generated-video.mp4'
  });
}

// ============================================
// CHARACTER IMAGE
// ============================================

async function saveCharacterImage(input = {}) {
  return saveMedia({
    ...input,
    category: 'characters',
    contentType: input.contentType || 'image/png',
    fileName: input.fileName || 'character-reference.png'
  });
}

// ============================================
// GENERATED AUDIO
// ============================================

async function saveAudio(input = {}) {
  return saveMedia({
    ...input,
    category: 'audio',
    contentType: input.contentType || 'audio/wav',
    fileName: input.fileName || 'generated-audio.wav'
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
