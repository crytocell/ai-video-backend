
'use strict';

const { getStore } = require('@netlify/blobs');

const STORE_NAME = 'flow-ai-media';

const MAX_FILE_SIZE = 100 * 1024 * 1024;

const ALLOWED_MIME_TYPES = [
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
  return getStore({
    name: STORE_NAME,
    consistency: 'strong'
  });
}

// ============================================
// VALIDATION
// ============================================

function validateFile({ buffer, contentType }) {
  if (!Buffer.isBuffer(buffer)) {
    throw new Error('File data must be a Buffer.');
  }

  if (buffer.length === 0) {
    throw new Error('Cannot upload an empty file.');
  }

  if (buffer.length > MAX_FILE_SIZE) {
    throw new Error('File exceeds the 100 MB limit.');
  }

  if (!ALLOWED_MIME_TYPES.includes(contentType)) {
    throw new Error('Unsupported file content type.');
  }

  return true;
}

// ============================================
// STORAGE KEY HELPERS
// ============================================

function safeFileName(fileName) {
  return String(fileName || 'file')
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 120);
}

function createStorageKey({
  userId,
  category,
  fileName,
  storageKey
}) {
  if (!userId || !category) {
    throw new Error('User ID and category are required.');
  }

  const prefix = `${userId}/${category}/`;

  // Deterministic key supplied by an idempotent operation.
  if (storageKey) {
    const normalizedKey = String(storageKey);

    if (
      !normalizedKey.startsWith(prefix) ||
      normalizedKey.includes('..') ||
      normalizedKey.includes('\\')
    ) {
      throw new Error('Invalid deterministic storage key.');
    }

    return normalizedKey;
  }

  // Ordinary uploads receive unique keys.
  return (
    `${prefix}${Date.now()}-` +
    safeFileName(fileName)
  );
}

// ============================================
// UPLOAD MEDIA
// ============================================

async function uploadMedia(input) {
  const {
    userId,
    category,
    fileName,
    contentType,
    buffer,
    storageKey
  } = input || {};

  validateFile({
    buffer,
    contentType
  });

  const key = createStorageKey({
    userId,
    category,
    fileName,
    storageKey
  });

  const store = getStorage();

  const metadata = {
    userId,
    category,
    fileName: safeFileName(fileName),
    contentType,
    size: buffer.length,
    uploadedAt: new Date().toISOString()
  };

  // Deterministic uploads must never overwrite an existing file.
  if (storageKey) {
    const result = await store.set(key, buffer, {
      onlyIfNew: true,
      metadata
    });

    if (result?.modified === false) {
      const existing = await store.getWithMetadata(key, {
        consistency: 'strong',
        type: 'arrayBuffer'
      });

      if (!existing) {
        throw new Error(
          'Existing idempotent file could not be retrieved.'
        );
      }

      const existingMetadata = existing.metadata || {};

      if (
        existingMetadata.userId !== userId ||
        existingMetadata.category !== category
      ) {
        throw new Error(
          'Existing storage object does not belong to this upload.'
        );
      }

      const existingBuffer = Buffer.from(existing.data);

      if (!existingBuffer.length) {
        throw new Error('Existing storage object is empty.');
      }

      return {
        key,
        size: existingBuffer.length,
        contentType:
          existingMetadata.contentType || contentType,
        existing: true
      };
    }
  } else {
    await store.set(key, buffer, {
      metadata
    });
  }

  return {
    key,
    size: buffer.length,
    contentType,
    existing: false
  };
}

// ============================================
// RETRIEVE MEDIA
// ============================================

async function getMedia(key) {
  if (!key) {
    throw new Error('Storage key is required.');
  }

  const store = getStorage();

  const result = await store.getWithMetadata(key, {
    consistency: 'strong',
    type: 'arrayBuffer'
  });

  if (!result) {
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
  if (!key) {
    throw new Error('Storage key is required.');
  }

  const store = getStorage();

  await store.delete(key);

  return {
    success: true,
    key
  };
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  MAX_FILE_SIZE,
  ALLOWED_MIME_TYPES,
  getStorage,
  validateFile,
  createStorageKey,
  uploadMedia,
  getMedia,
  deleteMedia
};
