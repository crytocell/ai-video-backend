
const { getStore } = require('@netlify/blobs');

const STORE_NAME = 'flow-ai-media';

const MAX_FILE_SIZE = 100 * 1024 * 1024; // 100 MB

const ALLOWED_CONTENT_TYPES = [
  'video/mp4',
  'video/webm',
  'image/jpeg',
  'image/png',
  'image/webp',
  'audio/mpeg',
  'audio/wav',
  'audio/mp4'
];

function getStorage() {
  if (process.env.NODE_ENV === 'development') {
    if (!process.env.NETLIFY_SITE_ID || !process.env.NETLIFY_AUTH_TOKEN) {
      throw new Error(
        'Netlify Blobs requires NETLIFY_SITE_ID and NETLIFY_AUTH_TOKEN outside Netlify.'
      );
    }
  }

  return getStore({
    name: STORE_NAME
  });
}

function validateFile(contentType, size) {
  if (!ALLOWED_CONTENT_TYPES.includes(contentType)) {
    throw new Error('Unsupported media file type.');
  }

  if (!Number.isFinite(size) || size <= 0) {
    throw new Error('Invalid file size.');
  }

  if (size > MAX_FILE_SIZE) {
    throw new Error('File exceeds the 100 MB storage limit.');
  }

  return true;
}

function createStorageKey(userId, category, fileName) {
  const safeUserId = String(userId).replace(/[^a-zA-Z0-9_-]/g, '');

  const safeCategory = String(category)
    .replace(/[^a-zA-Z0-9_-]/g, '');

  const safeFileName = String(fileName)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 120);

  if (!safeUserId || !safeCategory || !safeFileName) {
    throw new Error('Invalid storage key information.');
  }

  return `${safeUserId}/${safeCategory}/${Date.now()}-${safeFileName}`;
}

async function uploadMedia({
  userId,
  category,
  fileName,
  contentType,
  buffer
}) {
  if (!Buffer.isBuffer(buffer)) {
    throw new Error('Media content must be a Buffer.');
  }

  validateFile(contentType, buffer.length);

  const store = getStorage();

  const key = createStorageKey(
    userId,
    category,
    fileName
  );

  await store.set(key, buffer, {
    metadata: {
      userId: String(userId),
      category: String(category),
      fileName: String(fileName),
      contentType,
      uploadedAt: new Date().toISOString()
    }
  });

  return {
    key,
    size: buffer.length,
    contentType
  };
}

async function getMedia(key) {
  if (!key || typeof key !== 'string') {
    throw new Error('A valid media key is required.');
  }

  const store = getStorage();

  const result = await store.getWithMetadata(key, {
    type: 'arrayBuffer'
  });

  if (!result || !result.data) {
    return null;
  }

  return {
    buffer: Buffer.from(result.data),
    metadata: result.metadata || {}
  };
}

async function deleteMedia(key) {
  if (!key || typeof key !== 'string') {
    throw new Error('A valid media key is required.');
  }

  const store = getStorage();

  await store.delete(key);

  return true;
}

module.exports = {
  STORE_NAME,
  MAX_FILE_SIZE,
  ALLOWED_CONTENT_TYPES,
  getStorage,
  validateFile,
  createStorageKey,
  uploadMedia,
  getMedia,
  deleteMedia
};
