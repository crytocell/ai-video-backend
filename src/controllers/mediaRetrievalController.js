
'use strict';

const { getTable } = require('../config/database');
const { retrieveMedia } = require('../services/mediaService');

const ASSETS_TABLE = 'GENERATED_ASSETS';

function escapeFormulaValue(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function getField(record, name) {
  return record?.fields?.[name] ?? null;
}

async function findUserAsset(assetId, userId) {
  const formula =
    `AND(RECORD_ID()='${escapeFormulaValue(assetId)}', ` +
    `{UserId}='${escapeFormulaValue(userId)}')`;

  const records = await getTable(ASSETS_TABLE)
    .select({
      filterByFormula: formula,
      maxRecords: 1
    })
    .firstPage();

  return records[0] || null;
}

function normalizeMediaResult(result) {
  if (Buffer.isBuffer(result)) {
    return {
      buffer: result,
      contentType: null
    };
  }

  if (result instanceof Uint8Array) {
    return {
      buffer: Buffer.from(result),
      contentType: null
    };
  }

  if (result && Buffer.isBuffer(result.buffer)) {
    return {
      buffer: result.buffer,
      contentType: result.contentType || null
    };
  }

  if (result && result.data && Buffer.isBuffer(result.data)) {
    return {
      buffer: result.data,
      contentType: result.contentType || null
    };
  }

  return null;
}

async function getAssetFile(req, res, next) {
  try {
    const asset = await findUserAsset(
      req.params.assetId,
      req.user.id
    );

    if (!asset) {
      return res.status(404).json({
        success: false,
        message: 'Media asset not found.'
      });
    }

    const storageKey = getField(asset, 'StorageKey');

    if (
      typeof storageKey !== 'string' ||
      !storageKey.startsWith(`${req.user.id}/`)
    ) {
      return res.status(404).json({
        success: false,
        message: 'Media asset not found.'
      });
    }

    const mediaResult = await retrieveMedia({
      userId: req.user.id,
      storageKey
    });

    const media = normalizeMediaResult(mediaResult);

    if (!media || !media.buffer.length) {
      return res.status(404).json({
        success: false,
        message: 'Media file could not be found.'
      });
    }

    const contentType =
      media.contentType ||
      getField(asset, 'ContentType') ||
      'application/octet-stream';

    const allowedTypes = [
      'image/jpeg',
      'image/png',
      'image/webp',
      'video/mp4',
      'video/webm',
      'audio/mpeg',
      'audio/wav',
      'audio/mp4'
    ];

    if (!allowedTypes.includes(contentType)) {
      return res.status(415).json({
        success: false,
        message: 'Unsupported media content type.'
      });
    }

    res.set({
      'Content-Type': contentType,
      'Content-Length': String(media.buffer.length),
      'Content-Disposition': 'inline',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff'
    });

    return res.status(200).send(media.buffer);
  } catch (error) {
    next(error);
  }
}

module.exports = {
  getAssetFile
};
