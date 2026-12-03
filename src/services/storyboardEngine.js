
'use strict';

const { getTable } = require('../config/database');

const PROJECTS_TABLE = 'PROJECTS';
const SCENES_TABLE = 'SCENES';

const MAX_SCENES = 20;
const MAX_SCENE_DURATION = 8.5;
const MAX_VIDEO_DURATION = 30;
const MAX_DESCRIPTION_LENGTH = 2000;
const MAX_PROMPT_LENGTH = 5000;

// ============================================
// HELPERS
// ============================================

function escapeFormulaString(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function parseNumber(value, fallback) {
  const number = Number(value);

  return Number.isFinite(number) ? number : fallback;
}

function formatScene(record) {
  const fields = record.fields || {};

  return {
    id: record.id,
    userId: fields.UserId,
    projectId: fields.ProjectId,
    sceneNumber: Number(fields.SceneNumber) || 1,
    name: fields.Name || '',
    description: fields.Description || '',
    prompt: fields.Prompt || '',
    duration: Number(fields.Duration) || 0,
    status: fields.Status || 'Draft',
    videoAssetId: fields.VideoAssetId || null,
    createdAt: fields.CreatedAt || null
  };
}

function validateScene(scene, index) {
  if (!scene || typeof scene !== 'object') {
    return `Scene ${index + 1} must be an object.`;
  }

  if (
    typeof scene.description !== 'string' ||
    !scene.description.trim() ||
    scene.description.length > MAX_DESCRIPTION_LENGTH
  ) {
    return `Scene ${index + 1} needs a description of no more than 2000 characters.`;
  }

  if (
    typeof scene.prompt !== 'string' ||
    !scene.prompt.trim() ||
    scene.prompt.length > MAX_PROMPT_LENGTH
  ) {
    return `Scene ${index + 1} needs a generation prompt of no more than 5000 characters.`;
  }

  const duration = Number(scene.duration);

  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > MAX_SCENE_DURATION
  ) {
    return `Scene ${index + 1} must be longer than 0 and no longer than ${MAX_SCENE_DURATION} seconds.`;
  }

  return null;
}

// ============================================
// PROJECT ACCESS
// ============================================

async function getOwnedProject(projectId, userId) {
  if (!projectId || !userId) {
    throw new Error('Project ID and user ID are required.');
  }

  let project;

  try {
    project = await getTable(PROJECTS_TABLE).find(projectId);
  } catch (error) {
    if (
      error.statusCode === 404 ||
      error.error === 'NOT_FOUND'
    ) {
      throw new Error('Project not found.');
    }

    throw error;
  }

  if (
    String(project.fields.UserId) !== String(userId) ||
    String(project.fields.Status || 'Active').toLowerCase() !== 'active'
  ) {
    throw new Error('Project not found.');
  }

  return project;
}

// ============================================
// VALIDATE STORYBOARD
// ============================================

function validateStoryboard(scenes) {
  if (!Array.isArray(scenes) || scenes.length === 0) {
    return {
      valid: false,
      error: 'A storyboard must contain at least one scene.'
    };
  }

  if (scenes.length > MAX_SCENES) {
    return {
      valid: false,
      error: `A storyboard cannot contain more than ${MAX_SCENES} scenes.`
    };
  }

  let totalDuration = 0;

  for (let index = 0; index < scenes.length; index += 1) {
    const error = validateScene(scenes[index], index);

    if (error) {
      return {
        valid: false,
        error
      };
    }

    totalDuration += Number(scenes[index].duration);
  }

  if (totalDuration > MAX_VIDEO_DURATION) {
    return {
      valid: false,
      error: `The complete video cannot exceed ${MAX_VIDEO_DURATION} seconds.`
    };
  }

  return {
    valid: true,
    totalDuration: Number(totalDuration.toFixed(2)),
    sceneCount: scenes.length
  };
}

// ============================================
// CREATE STORYBOARD
// ============================================

async function createStoryboard({
  userId,
  projectId,
  scenes
}) {
  await getOwnedProject(projectId, userId);

  const validation = validateStoryboard(scenes);

  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const now = new Date().toISOString();

  const recordsToCreate = scenes.map((scene, index) => ({
    fields: {
      Name: `Scene ${index + 1}`,
      UserId: String(userId),
      ProjectId: String(projectId),
      SceneNumber: index + 1,
      Description: scene.description.trim(),
      Prompt: scene.prompt.trim(),
      Duration: Number(scene.duration),
      Status: 'Draft',
      CreatedAt: now
    }
  }));

  // Airtable supports batches of up to 10 records.
  const createdRecords = [];

  for (
    let index = 0;
    index < recordsToCreate.length;
    index += 10
  ) {
    const batch = recordsToCreate.slice(index, index + 10);

    const created = await getTable(SCENES_TABLE).create(batch);

    createdRecords.push(...created);
  }

  return {
    success: true,
    projectId,
    sceneCount: createdRecords.length,
    totalDuration: validation.totalDuration,
    scenes: createdRecords.map(formatScene)
  };
}

// ============================================
// GET STORYBOARD
// ============================================

async function getStoryboard({
  userId,
  projectId
}) {
  await getOwnedProject(projectId, userId);

  const formula =
    `AND(` +
    `{UserId}='${escapeFormulaString(userId)}',` +
    `{ProjectId}='${escapeFormulaString(projectId)}'` +
    `)`;

  const records = await getTable(SCENES_TABLE)
    .select({
      filterByFormula: formula,
      sort: [
        {
          field: 'SceneNumber',
          direction: 'asc'
        }
      ],
      pageSize: 100
    })
    .all();

  const scenes = records.map(formatScene);

  const totalDuration = scenes.reduce(
    (total, scene) => total + scene.duration,
    0
  );

  return {
    success: true,
    projectId,
    sceneCount: scenes.length,
    totalDuration: Number(totalDuration.toFixed(2)),
    scenes
  };
}

// ============================================
// DELETE STORYBOARD
// ============================================

async function deleteStoryboard({
  userId,
  projectId
}) {
  await getOwnedProject(projectId, userId);

  const formula =
    `AND(` +
    `{UserId}='${escapeFormulaString(userId)}',` +
    `{ProjectId}='${escapeFormulaString(projectId)}'` +
    `)`;

  const records = await getTable(SCENES_TABLE)
    .select({
      filterByFormula: formula,
      fields: ['UserId', 'ProjectId'],
      pageSize: 100
    })
    .all();

  let deletedCount = 0;

  for (let index = 0; index < records.length; index += 10) {
    const batch = records.slice(index, index + 10);

    await getTable(SCENES_TABLE).destroy(
      batch.map(record => record.id)
    );

    deletedCount += batch.length;
  }

  return {
    success: true,
    projectId,
    deletedCount
  };
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  validateStoryboard,
  createStoryboard,
  getStoryboard,
  deleteStoryboard
};
