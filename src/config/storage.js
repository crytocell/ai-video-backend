
'use strict';

const { getStore } = require('@netlify/blobs');
const env = require('./env');

const STORE_NAME = 'flow-ai-media';

const MAX_FILE_SIZE = 100 * 1024 * 1024;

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

// ============================================
// STORAGE CONFIGURATION
// ============================================

function getStorage() {
  const options = {
    name: STORE_NAME
  };

  // Explicit credentials are needed when running
  // outside a Netlify-hosted environment.
  if (env.NETLIFY_SITE_ID && env.NETLIFY_AUTH_TOKEN) {
    options.siteID = env.NETLIFY_SITE_ID;
    options.token = env.NETLIFY_AUTH_TOKEN;
  }

  return getStore(options);
}

// ============================================
// VALIDATE FILE
// ============================================

function validateFile(contentType, size) {
  if (!ALLOWED_CONTENT_TYPES.includes(contentType)) {
    throw new Error(
      `Unsupported media type: ${contentType}`
    );
  }

  if (!Number.isFinite(Number(size)) || Number(size) <= 0) {
    throw new Error('Invalid or empty media file.');
  }

  if (Number(size) > MAX_FILE_SIZE) {
    throw new Error(
      'Media file exceeds the 100 MB size limit.'
    );
  }

  return true;
}

// ============================================
// SANITIZE FILE NAME
// ============================================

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

  if (
    !safeName ||
    safeName === '.' ||
    safeName === '..'
  ) {
    throw new Error('Invalid file name.');
  }

  return safeName;
}

// ============================================
// VALIDATE STORAGE IDENTIFIERS
// ============================================

function validateIdentifier(value, label) {
  if (
    typeof value !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,150}$/.test(value)
  ) {
    throw new Error(`Invalid ${label}.`);
  }
}

function validateCategory(category) {
  if (
    typeof category !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,50}$/.test(category)
  ) {
    throw new Error('Invalid media category.');
  }
}

// ============================================
// CREATE STORAGE KEY
// ============================================

function createStorageKey({
  userId,
  category,
  fileName
}) {
  validateIdentifier(userId, 'user ID');
  validateCategory(category);

  const safeFileName = sanitizeFileName(fileName);

  return [
    userId,
    category,
    `${Date.now()}-${safeFileName}`
  ].join('/');
}

// ============================================
// UPLOAD MEDIA
// ============================================

async function uploadMedia(input = {}) {
  const {
    userId,
    category,
    fileName,
    contentType,
    buffer
  } = input;

  validateIdentifier(userId, 'user ID');
  validateCategory(category);

  if (!Buffer.isBuffer(buffer)) {
    throw new Error('Media must be supplied as a Buffer.');
  }

  validateFile(contentType, buffer.length);

  const safeFileName = sanitizeFileName(fileName);

  const key = createStorageKey({
    userId,
    category,
    fileName: safeFileName
  });

  const metadata = {
    userId,
    category,
    fileName: safeFileName,
    contentType,
    uploadedAt: new Date().toISOString()
  };

  const store = getStorage();

  await store.set(key, buffer, {
    metadata
  });

  return {
    key,
    size: buffer.length,
    contentType
  };
}

// ============================================
// RETRIEVE MEDIA
// ============================================

async function getMedia(key) {
  if (
    typeof key !== 'string' ||
    !key.trim() ||
    key.startsWith('/') ||
    key.includes('..') ||
    key.includes('\\')
  ) {
    throw new Error('Invalid storage key.');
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

// ============================================
// DELETE MEDIA
// ============================================

async function deleteMedia(key) {
  if (
    typeof key !== 'string' ||
    !key.trim() ||
    key.startsWith('/') ||
    key.includes('..') ||
    key.includes('\\')
  ) {
    throw new Error('Invalid storage key.');
  }

  const store = getStorage();

  await store.delete(key);

  return true;
}

// ============================================
// EXPORTS
// ============================================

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
