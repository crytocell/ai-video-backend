
'use strict';

const {
  retrieveMedia
} = require('../services/mediaService');

const {
  getTable
} = require('../config/database');

const ASSETS_TABLE = 'GENERATED_ASSETS';

const MAX_STORAGE_KEY_LENGTH = 500;

const ALLOWED_CONTENT_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'image/jpeg',
  'image/png',
  'image/webp',
  'audio/mpeg',
  'audio/wav',
  'audio/mp4'
]);

// ============================================
// HELPERS
// ============================================

function sendError(res, status, message) {
  return res.status(status).json({
    success: false,
    message
  });
}

function getUserId(req) {
  return req.user?.id || null;
}

function escapeFormulaValue(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function getSafeContentType(result, assetFields) {
  const candidates = [
    result?.metadata?.contentType,
    assetFields?.ContentType
  ];

  for (const candidate of candidates) {
    if (typeof candidate !== 'string') {
      continue;
    }

    const contentType = candidate
      .split(';')[0]
      .trim()
      .toLowerCase();

    if (ALLOWED_CONTENT_TYPES.has(contentType)) {
      return contentType;
    }
  }

  return null;
}

function sendMediaResponse(res, result, assetFields) {
  if (
    !result ||
    !Buffer.isBuffer(result.buffer) ||
    result.buffer.length === 0
  ) {
    return sendError(
      res,
      404,
      'Media file could not be retrieved.'
    );
  }

  const contentType = getSafeContentType(
    result,
    assetFields
  );

  if (!contentType) {
    return sendError(
      res,
      415,
      'This media file has an unsupported content type.'
    );
  }

  res.set({
    'Content-Type': contentType,
    'Content-Length': String(result.buffer.length),
    'Content-Disposition': 'inline',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff'
  });

  return res.status(200).send(result.buffer);
}

async function findOwnedAsset(assetId, userId) {
  if (!assetId || !userId) {
    return null;
  }

  try {
    const record = await getTable(ASSETS_TABLE).find(assetId);

    if (
      String(record.fields?.UserId) !== String(userId)
    ) {
      return null;
    }

    return record;

  } catch (error) {
    if (
      error.statusCode === 404 ||
      error.error === 'NOT_FOUND'
    ) {
      return null;
    }

    throw error;
  }
}

async function findOwnedStorageKey(storageKey, userId) {
  const formula =
    `AND({UserId}='${escapeFormulaValue(userId)}',` +
    `{StorageKey}='${escapeFormulaValue(storageKey)}')`;

  const records = await getTable(ASSETS_TABLE)
    .select({
      filterByFormula: formula,
      maxRecords: 1
    })
    .firstPage();

  return records[0] || null;
}

// ============================================
// RETRIEVE MEDIA BY ASSET ID
// GET /api/media/assets/:assetId
// ============================================

async function getAssetMedia(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(
        res,
        401,
        'Authentication required.'
      );
    }

    const asset = await findOwnedAsset(
      req.params.assetId,
      userId
    );

    if (!asset) {
      return sendError(
        res,
        404,
        'Media not found.'
      );
    }

    const assetFields = asset.fields || {};
    const storageKey = assetFields.StorageKey;

    if (
      typeof storageKey !== 'string' ||
      !storageKey.trim()
    ) {
      return sendError(
        res,
        404,
        'Media file is unavailable.'
      );
    }

    const result = await retrieveMedia({
      userId,
      key: storageKey
    });

    return sendMediaResponse(
      res,
      result,
      assetFields
    );

  } catch (error) {
    console.error(
      'Retrieve asset media error:',
      error
    );

    if (error.statusCode === 404) {
      return sendError(
        res,
        404,
        'Media not found.'
      );
    }

    return sendError(
      res,
      500,
      'Unable to retrieve media right now.'
    );
  }
}

// ============================================
// RETRIEVE MEDIA BY STORAGE KEY
// GET /api/media/file
// ============================================

async function getMediaFile(req, res) {
  try {
    const userId = getUserId(req);
    const storageKey = req.query.key;

    if (!userId) {
      return sendError(
        res,
        401,
        'Authentication required.'
      );
    }

    if (
      typeof storageKey !== 'string' ||
      !storageKey.trim() ||
      storageKey.length > MAX_STORAGE_KEY_LENGTH
    ) {
      return sendError(
        res,
        400,
        'A valid media key is required.'
      );
    }

    const asset = await findOwnedStorageKey(
      storageKey,
      userId
    );

    if (!asset) {
      return sendError(
        res,
        404,
        'Media not found.'
      );
    }

    const result = await retrieveMedia({
      userId,
      key: storageKey
    });

    return sendMediaResponse(
      res,
      result,
      asset.fields || {}
    );

  } catch (error) {
    console.error(
      'Retrieve media file error:',
      error
    );

    if (error.statusCode === 404) {
      return sendError(
        res,
        404,
        'Media not found.'
      );
    }

    return sendError(
      res,
      500,
      'Unable to retrieve media right now.'
    );
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  getAssetMedia,
  getMediaFile
};
