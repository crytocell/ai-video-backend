
'use strict';

const {
  retrieveMedia
} = require('../services/mediaService');

const {
  getTable
} = require('../config/database');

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

async function findOwnedAsset(assetId, userId) {
  if (!assetId || !userId) {
    return null;
  }

  try {
    const record = await getTable('GENERATED_ASSETS').find(assetId);

    if (
      String(record.fields.UserId) !== String(userId)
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

// ============================================
// RETRIEVE MEDIA BY ASSET ID
// GET /api/media/assets/:assetId
// ============================================

async function getAssetMedia(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const asset = await findOwnedAsset(
      req.params.assetId,
      userId
    );

    if (!asset) {
      return sendError(res, 404, 'Media not found.');
    }

    const storageKey = asset.fields.StorageKey;

    if (!storageKey) {
      return sendError(
        res,
        404,
        'Media file is unavailable.'
      );
    }

    const result = await retrieveMedia({
      userId,
      key: storageKey,
      storageKey
    });

    if (!result || !result.buffer) {
      return sendError(
        res,
        404,
        'Media file could not be retrieved.'
      );
    }

    const contentType =
      result.metadata?.contentType ||
      asset.fields.ContentType ||
      'application/octet-stream';

    res.set({
      'Content-Type': contentType,
      'Content-Length': String(result.buffer.length),
      'Content-Disposition': 'inline',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff'
    });

    return res.status(200).send(result.buffer);

  } catch (error) {
    console.error('Retrieve asset media error:', error);

    if (error.statusCode === 404) {
      return sendError(res, 404, 'Media not found.');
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
      return sendError(res, 401, 'Authentication required.');
    }

    if (
      typeof storageKey !== 'string' ||
      !storageKey.trim() ||
      storageKey.length > 500
    ) {
      return sendError(res, 400, 'A valid media key is required.');
    }

    // Only allow access to files registered to this user.
    const records = await getTable('GENERATED_ASSETS')
      .select({
        filterByFormula:
          `AND({UserId}='${String(userId)
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'")}',` +
          `{StorageKey}='${String(storageKey)
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'")}')`,
        maxRecords: 1
      })
      .firstPage();

    if (!records.length) {
      return sendError(res, 404, 'Media not found.');
    }

    const result = await retrieveMedia({
      userId,
      key: storageKey,
      storageKey
    });

    if (!result || !result.buffer) {
      return sendError(res, 404, 'Media file not found.');
    }

    const contentType =
      result.metadata?.contentType ||
      records[0].fields.ContentType ||
      'application/octet-stream';

    res.set({
      'Content-Type': contentType,
      'Content-Length': String(result.buffer.length),
      'Content-Disposition': 'inline',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff'
    });

    return res.status(200).send(result.buffer);

  } catch (error) {
    console.error('Retrieve media file error:', error);

    if (error.statusCode === 404) {
      return sendError(res, 404, 'Media not found.');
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
