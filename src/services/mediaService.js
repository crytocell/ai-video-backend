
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

function validateUserId(userId) {
  const value = String(userId || '').trim();

  if (!/^[a-zA-Z0-9_-]{1,150}$/.test(value)) {
    throw new Error('Invalid user ID.');
  }

  return value;
}

function validateCategory(category) {
  if (!ALLOWED_CATEGORIES.includes(category)) {
    throw new Error('Unsupported media category.');
  }

  return category;
}

function validateFileName(fileName) {
  const value = String(fileName || '').trim();

  if (!value || value.length > 180) {
    throw new Error('Invalid file name.');
  }

  if (
    value.includes('/') ||
    value.includes('\\') ||
    value.includes('..')
  ) {
    throw new Error('File name contains invalid characters.');
  }

  return value.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function validateStorageKey(key, userId) {
  const value = String(key || '').trim();

  if (
    !value ||
    value.length > 500 ||
    value.startsWith('/') ||
    value.includes('..') ||
    value.includes('\\') ||
    value.includes('://')
  ) {
    throw new Error('Invalid media storage key.');
  }

  const expectedPrefix = `${userId}/`;

  if (!value.startsWith(expectedPrefix)) {
    const error = new Error('You do not have permission to access this media.');
    error.statusCode = 403;
    throw error;
  }

  return value;
}

async function saveMedia(input) {
  if (!input || !Buffer.isBuffer(input.buffer)) {
    throw new Error('A valid media buffer is required.');
  }

  const userId = validateUserId(input.userId);
  const category = validateCategory(input.category);
  const fileName = validateFileName(input.fileName);
  const contentType = String(input.contentType || '').toLowerCase();

  if (input.buffer.length > MAX_FILE_SIZE) {
    throw new Error('Media exceeds the maximum upload size.');
  }

  validateFile(contentType, input.buffer.length);

  const result = await uploadMedia({
    userId,
    category,
    fileName,
    contentType,
    buffer: input.buffer
  });

  if (!result || !result.key) {
    throw new Error('Media storage did not return a storage key.');
  }

  return {
    success: true,
    key: result.key,
    size: result.size,
    contentType: result.contentType
  };
}

async function retrieveMedia(input) {
  const userId = validateUserId(input.userId);
  const key = validateStorageKey(input.key, userId);

  const result = await getMedia(key);

  if (!result) {
    const error = new Error('Media was not found.');
    error.statusCode = 404;
    throw error;
  }

  return {
    buffer: result.buffer,
    metadata: result.metadata || {}
  };
}

async function removeMedia(input) {
  const userId = validateUserId(input.userId);
  const key = validateStorageKey(input.key, userId);

  const existing = await getMedia(key);

  if (!existing) {
    const error = new Error('Media was not found.');
    error.statusCode = 404;
    throw error;
  }

  await deleteMedia(key);

  return {
    success: true,
    key
  };
}

async function saveGeneratedVideo(input) {
  return saveMedia({
    userId: input.userId,
    category: 'videos',
    fileName: input.fileName || 'generated-video.mp4',
    contentType: input.contentType || 'video/mp4',
    buffer: input.buffer
  });
}

async function saveCharacterImage(input) {
  return saveMedia({
    userId: input.userId,
    category: 'characters',
    fileName: input.fileName || 'character-reference.png',
    contentType: input.contentType || 'image/png',
    buffer: input.buffer
  });
}

async function saveAudio(input) {
  return saveMedia({
    userId: input.userId,
    category: 'audio',
    fileName: input.fileName || 'generated-audio.wav',
    contentType: input.contentType || 'audio/wav',
    buffer: input.buffer
  });
}

module.exports = {
  saveMedia,
  retrieveMedia,
  removeMedia,
  saveGeneratedVideo,
  saveCharacterImage,
  saveAudio
};
