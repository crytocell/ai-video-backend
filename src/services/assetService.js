
'use strict';

const { getTable, TABLES } = require('../config/database');

const ALLOWED_ASSET_TYPES = Object.freeze([
  'video',
  'image',
  'audio',
  'thumbnail',
  'export'
]);

function requiredString(value, fieldName) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${fieldName} is required.`);
  }

  return value.trim();
}

function optionalString(value) {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  return String(value);
}

function optionalNumber(value, fieldName) {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  const number = Number(value);

  if (!Number.isFinite(number) || number < 0) {
    throw new Error(`${fieldName} must be a valid non-negative number.`);
  }

  return number;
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
    fileSize: fields.FileSize || 0,
    duration: fields.Duration ?? null,
    provider: fields.Provider || null,
    createdAt: fields.CreatedAt || null
  };
}

async function createGeneratedAsset({
  name,
  userId,
  projectId,
  jobId,
  sceneId,
  characterId,
  type,
  fileUrl,
  storageKey,
  contentType,
  fileSize,
  duration,
  provider
}) {
  const assetName = requiredString(name, 'Asset name');
  const ownerId = requiredString(userId, 'User ID');
  const assetType = requiredString(type, 'Asset type').toLowerCase();

  if (!ALLOWED_ASSET_TYPES.includes(assetType)) {
    throw new Error('Unsupported asset type.');
  }

  const fields = {
    Name: assetName,
    UserId: ownerId,
    Type: assetType,
    CreatedAt: new Date().toISOString()
  };

  const optionalFields = {
    ProjectId: optionalString(projectId),
    JobId: optionalString(jobId),
    SceneId: optionalString(sceneId),
    CharacterId: optionalString(characterId),
    FileUrl: optionalString(fileUrl),
    StorageKey: optionalString(storageKey),
    ContentType: optionalString(contentType),
    Provider: optionalString(provider),
    FileSize: optionalNumber(fileSize, 'File size'),
    Duration: optionalNumber(duration, 'Duration')
  };

  for (const [key, value] of Object.entries(optionalFields)) {
    if (value !== undefined) {
      fields[key] = value;
    }
  }

  const table = getTable(TABLES.GENERATED_ASSETS);

  const record = await table.create([
    { fields }
  ]);

  return formatAsset(record[0]);
}

async function getAssetById(assetId) {
  const id = requiredString(assetId, 'Asset ID');

  const table = getTable(TABLES.GENERATED_ASSETS);
  const record = await table.find(id);

  return formatAsset(record);
}

async function createAssets(records) {
  if (!Array.isArray(records) || records.length === 0) {
    return [];
  }

  const created = [];

  // Airtable batch creation supports up to 10 records per request.
  for (let index = 0; index < records.length; index += 10) {
    const batch = records.slice(index, index + 10);

    const results = await Promise.all(
      batch.map((asset) => createGeneratedAsset(asset))
    );

    created.push(...results);
  }

  return created;
}

module.exports = {
  ALLOWED_ASSET_TYPES,
  createGeneratedAsset,
  getAssetById,
  createAssets,
  formatAsset
};
