
'use strict';

const {
  getTable,
  TABLES
} = require('../config/database');

const ALLOWED_ASSET_TYPES = [
  'video',
  'image',
  'audio',
  'thumbnail',
  'export'
];

function getAssetsTable() {
  return getTable(TABLES.GENERATED_ASSETS);
}

function escapeFormula(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function parseNumber(value) {
  if (value === undefined || value === null || value === '') {
    return null;
  }

  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function formatAsset(record) {
  if (!record) return null;

  const fields = record.fields || {};

  return {
    id: record.id,
    name: fields.Name || '',
    userId: fields.UserId || '',
    projectId: fields.ProjectId || null,
    jobId: fields.JobId || null,
    sceneId: fields.SceneId || null,
    characterId: fields.CharacterId || null,
    type: fields.Type || '',
    fileUrl: fields.FileUrl || null,
    storageKey: fields.StorageKey || null,
    contentType: fields.ContentType || null,
    fileSize: parseNumber(fields.FileSize),
    duration: parseNumber(fields.Duration),
    provider: fields.Provider || null,
    createdAt: fields.CreatedAt || null
  };
}

function validateAsset(input) {
  if (!input || typeof input !== 'object') {
    throw new Error('Asset information is required.');
  }

  if (!input.name || !String(input.name).trim()) {
    throw new Error('Asset name is required.');
  }

  if (!input.userId || !String(input.userId).trim()) {
    throw new Error('User ID is required.');
  }

  if (!ALLOWED_ASSET_TYPES.includes(input.type)) {
    throw new Error('Unsupported asset type.');
  }

  for (const field of ['fileSize', 'duration']) {
    if (
      input[field] !== undefined &&
      input[field] !== null &&
      (
        !Number.isFinite(Number(input[field])) ||
        Number(input[field]) < 0
      )
    ) {
      throw new Error(`Invalid asset ${field}.`);
    }
  }

  return true;
}

function buildAssetFields(input) {
  const fields = {
    Name: String(input.name).trim(),
    UserId: String(input.userId),
    Type: input.type,
    CreatedAt: new Date().toISOString()
  };

  const optionalFields = {
    ProjectId: input.projectId,
    JobId: input.jobId,
    SceneId: input.sceneId,
    CharacterId: input.characterId,
    FileUrl: input.fileUrl,
    StorageKey: input.storageKey,
    ContentType: input.contentType,
    FileSize: input.fileSize,
    Duration: input.duration,
    Provider: input.provider
  };

  for (const [field, value] of Object.entries(optionalFields)) {
    if (
      value !== undefined &&
      value !== null &&
      value !== ''
    ) {
      fields[field] = value;
    }
  }

  return fields;
}

async function getAssetById(assetId) {
  if (!assetId) {
    throw new Error('Asset ID is required.');
  }

  const record = await getAssetsTable().find(assetId);
  return formatAsset(record);
}

async function getAssetsByJobId(jobId, userId) {
  if (!jobId) {
    throw new Error('Job ID is required for asset lookup.');
  }

  if (!userId) {
    throw new Error('User ID is required for asset lookup.');
  }

  const records = await getAssetsTable().select({
    filterByFormula: `AND({JobId}='${escapeFormula(jobId)}',{UserId}='${escapeFormula(userId)}')`,
    sort: [
      {
        field: 'CreatedAt',
        direction: 'asc'
      }
    ]
  }).all();

  return records.map(formatAsset);
}

async function findGeneratedAsset({
  jobId,
  type,
  name,
  userId
} = {}) {
  if (!jobId) {
    throw new Error('Job ID is required for asset lookup.');
  }

  const conditions = [
    `{JobId}='${escapeFormula(jobId)}'`
  ];

  if (type) {
    conditions.push(`{Type}='${escapeFormula(type)}'`);
  }

  if (name) {
    conditions.push(`{Name}='${escapeFormula(name)}'`);
  }

  if (userId) {
    conditions.push(`{UserId}='${escapeFormula(userId)}'`);
  }

  const formula = conditions.length === 1
    ? conditions[0]
    : `AND(${conditions.join(',')})`;

  const records = await getAssetsTable().select({
    filterByFormula: formula,
    sort: [
      {
        field: 'CreatedAt',
        direction: 'asc'
      }
    ],
    maxRecords: 1
  }).firstPage();

  return records.length
    ? formatAsset(records[0])
    : null;
}

async function createGeneratedAsset(input) {
  validateAsset(input);

  const table = getAssetsTable();

  if (input.jobId) {
    const existing = await findGeneratedAsset({
      jobId: input.jobId,
      type: input.type,
      name: String(input.name).trim(),
      userId: input.userId
    });

    if (existing) {
      return existing;
    }
  }

  const record = await table.create(buildAssetFields(input));
  return formatAsset(record);
}

async function createAssets(inputs = []) {
  if (!Array.isArray(inputs)) {
    throw new Error('Assets must be supplied as an array.');
  }

  const results = [];

  for (let index = 0; index < inputs.length; index += 10) {
    const batch = inputs.slice(index, index + 10);

    const created = await Promise.all(
      batch.map(createGeneratedAsset)
    );

    results.push(...created);
  }

  return results;
}

module.exports = {
  ALLOWED_ASSET_TYPES,
  createGeneratedAsset,
  getAssetById,
  getAssetsByJobId,
  findGeneratedAsset,
  createAssets,
  formatAsset
};
