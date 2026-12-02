
'use strict';

const { getTable } = require('../config/database');

const ASSETS_TABLE = 'GENERATED_ASSETS';
const PROJECTS_TABLE = 'PROJECTS';

function escapeFormulaValue(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function getField(record, name) {
  return record.fields?.[name] ?? null;
}

function serializeAsset(record) {
  return {
    id: record.id,
    name: getField(record, 'Name'),
    userId: getField(record, 'UserId'),
    projectId: getField(record, 'ProjectId'),
    jobId: getField(record, 'JobId'),
    sceneId: getField(record, 'SceneId'),
    type: getField(record, 'Type'),
    fileUrl: getField(record, 'FileUrl'),
    storageKey: getField(record, 'StorageKey'),
    contentType: getField(record, 'ContentType'),
    fileSize: getField(record, 'FileSize'),
    duration: getField(record, 'Duration'),
    provider: getField(record, 'Provider'),
    createdAt: getField(record, 'CreatedAt')
  };
}

async function findUserProject(projectId, userId) {
  const formula =
    `AND(RECORD_ID()='${escapeFormulaValue(projectId)}', ` +
    `{UserId}='${escapeFormulaValue(userId)}')`;

  const records = await getTable(PROJECTS_TABLE)
    .select({
      filterByFormula: formula,
      maxRecords: 1
    })
    .firstPage();

  return records[0] || null;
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

async function getProjectAssets(req, res, next) {
  try {
    const { projectId } = req.params;

    const project = await findUserProject(projectId, req.user.id);

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.'
      });
    }

    const formula =
      `AND({UserId}='${escapeFormulaValue(req.user.id)}', ` +
      `{ProjectId}='${escapeFormulaValue(projectId)}')`;

    const records = await getTable(ASSETS_TABLE)
      .select({
        filterByFormula: formula,
        sort: [{ field: 'CreatedAt', direction: 'desc' }],
        maxRecords: 100
      })
      .all();

    return res.json({
      success: true,
      count: records.length,
      data: records.map(serializeAsset)
    });
  } catch (error) {
    next(error);
  }
}

async function getAsset(req, res, next) {
  try {
    const asset = await findUserAsset(
      req.params.assetId,
      req.user.id
    );

    if (!asset) {
      return res.status(404).json({
        success: false,
        message: 'Asset not found.'
      });
    }

    return res.json({
      success: true,
      data: serializeAsset(asset)
    });
  } catch (error) {
    next(error);
  }
}

async function getProjectAssetsByType(req, res, next) {
  try {
    const { projectId, type } = req.params;

    const allowedTypes = [
      'video',
      'image',
      'audio',
      'thumbnail',
      'export'
    ];

    if (!allowedTypes.includes(type)) {
      return res.status(400).json({
        success: false,
        message: 'Unsupported asset type.'
      });
    }

    const project = await findUserProject(projectId, req.user.id);

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.'
      });
    }

    const formula =
      `AND({UserId}='${escapeFormulaValue(req.user.id)}', ` +
      `{ProjectId}='${escapeFormulaValue(projectId)}', ` +
      `{Type}='${escapeFormulaValue(type)}')`;

    const records = await getTable(ASSETS_TABLE)
      .select({
        filterByFormula: formula,
        sort: [{ field: 'CreatedAt', direction: 'desc' }],
        maxRecords: 100
      })
      .all();

    return res.json({
      success: true,
      type,
      count: records.length,
      data: records.map(serializeAsset)
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  getProjectAssets,
  getAsset,
  getProjectAssetsByType
};
