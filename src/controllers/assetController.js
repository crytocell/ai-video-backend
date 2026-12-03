
'use strict';

const { getTable } = require('../config/database');

const ASSETS_TABLE = 'GENERATED_ASSETS';
const PROJECTS_TABLE = 'PROJECTS';

const ALLOWED_ASSET_TYPES = [
  'video',
  'image',
  'audio',
  'thumbnail',
  'export'
];

// ============================================
// HELPERS
// ============================================

function getUserId(req) {
  return req.user?.id || null;
}

function sendError(res, status, message) {
  return res.status(status).json({
    success: false,
    message
  });
}

function escapeFormulaString(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function formatAsset(record) {
  const fields = record.fields || {};

  return {
    id: record.id,
    name: fields.Name || '',
    userId: fields.UserId || null,
    projectId: fields.ProjectId || null,
    jobId: fields.JobId || null,
    sceneId: fields.SceneId || null,
    type: fields.Type || '',
    fileUrl: fields.FileUrl || null,
    storageKey: fields.StorageKey || null,
    contentType: fields.ContentType || null,
    fileSize: Number(fields.FileSize) || 0,
    duration: Number(fields.Duration) || 0,
    provider: fields.Provider || null,
    createdAt: fields.CreatedAt || null
  };
}

async function findOwnedProject(projectId, userId) {
  if (!projectId || !userId) {
    return null;
  }

  try {
    const project = await getTable(PROJECTS_TABLE).find(projectId);

    if (
      String(project.fields.UserId) !== String(userId) ||
      String(project.fields.Status || 'Active').toLowerCase() !== 'active'
    ) {
      return null;
    }

    return project;
  } catch (error) {
    if (error.statusCode === 404 || error.error === 'NOT_FOUND') {
      return null;
    }

    throw error;
  }
}

async function findOwnedAsset(assetId, userId) {
  if (!assetId || !userId) {
    return null;
  }

  try {
    const asset = await getTable(ASSETS_TABLE).find(assetId);

    if (String(asset.fields.UserId) !== String(userId)) {
      return null;
    }

    return asset;
  } catch (error) {
    if (error.statusCode === 404 || error.error === 'NOT_FOUND') {
      return null;
    }

    throw error;
  }
}

// ============================================
// GET ALL PROJECT ASSETS
// GET /api/assets/project/:projectId
// ============================================

async function getProjectAssets(req, res) {
  try {
    const userId = getUserId(req);
    const { projectId } = req.params;

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const project = await findOwnedProject(projectId, userId);

    if (!project) {
      return sendError(res, 404, 'Project not found.');
    }

    const formula =
      `AND(` +
      `{UserId}='${escapeFormulaString(userId)}',` +
      `{ProjectId}='${escapeFormulaString(projectId)}'` +
      `)`;

    const records = await getTable(ASSETS_TABLE)
      .select({
        filterByFormula: formula,
        sort: [
          {
            field: 'CreatedAt',
            direction: 'desc'
          }
        ],
        pageSize: 100
      })
      .all();

    return res.status(200).json({
      success: true,
      count: records.length,
      assets: records.map(formatAsset)
    });

  } catch (error) {
    console.error('Get project assets error:', error);

    return sendError(
      res,
      500,
      'Unable to retrieve project assets right now.'
    );
  }
}

// ============================================
// GET ASSETS BY TYPE
// GET /api/assets/project/:projectId/type/:type
// ============================================

async function getProjectAssetsByType(req, res) {
  try {
    const userId = getUserId(req);
    const { projectId, type } = req.params;

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const normalizedType = String(type || '').toLowerCase();

    if (!ALLOWED_ASSET_TYPES.includes(normalizedType)) {
      return sendError(
        res,
        400,
        'Unsupported asset type.'
      );
    }

    const project = await findOwnedProject(projectId, userId);

    if (!project) {
      return sendError(res, 404, 'Project not found.');
    }

    const formula =
      `AND(` +
      `{UserId}='${escapeFormulaString(userId)}',` +
      `{ProjectId}='${escapeFormulaString(projectId)}',` +
      `LOWER({Type})='${normalizedType}'` +
      `)`;

    const records = await getTable(ASSETS_TABLE)
      .select({
        filterByFormula: formula,
        sort: [
          {
            field: 'CreatedAt',
            direction: 'desc'
          }
        ],
        pageSize: 100
      })
      .all();

    return res.status(200).json({
      success: true,
      type: normalizedType,
      count: records.length,
      assets: records.map(formatAsset)
    });

  } catch (error) {
    console.error('Get assets by type error:', error);

    return sendError(
      res,
      500,
      'Unable to retrieve these assets right now.'
    );
  }
}

// ============================================
// GET ONE ASSET
// GET /api/assets/:assetId
// ============================================

async function getAsset(req, res) {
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
      return sendError(res, 404, 'Asset not found.');
    }

    return res.status(200).json({
      success: true,
      asset: formatAsset(asset)
    });

  } catch (error) {
    console.error('Get asset error:', error);

    return sendError(
      res,
      500,
      'Unable to retrieve this asset right now.'
    );
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  getProjectAssets,
  getAsset,
  getProjectAssetsByType
};
