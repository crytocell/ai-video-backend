'use strict';

const { getTable } = require('../config/database');

const SCENES_TABLE = 'SCENES';
const PROJECTS_TABLE = 'PROJECTS';

const MAX_DESCRIPTION_LENGTH = 2000;
const MAX_PROMPT_LENGTH = 5000;
const MAX_SCENE_DURATION = 8.5;
const MAX_VIDEO_DURATION = 30;
const MAX_SCENES = 10;

// ============================================
// HELPERS
// ============================================

function getUserId(req) {
  return req.user?.id || req.user?.userId || req.user?.user_id || null;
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

function formatScene(record) {
  const fields = record.fields || {};

  return {
    id: record.id,
    userId: fields.UserId,
    projectId: fields.ProjectId,
    sceneNumber: fields.SceneNumber || 1,
    name: fields.SceneName || '',
    description: fields.Description || '',
    prompt: fields.Prompt || '',
    duration: Number(fields.Duration) || 0,
    aspectRatio: fields.AspectRatio || '16:9',
    status: fields.Status || 'Draft',
    videoAssetId: fields.VideoJobId || null,
    createdAt: fields.CreatedAt || null,
    updatedAt: fields.UpdatedAt || null
  };
}

function getAirtableErrorDetails(error) {
  const airtableError = error?.error;
  return {
    message: error?.message || 'Unknown error',
    statusCode: error?.statusCode || error?.status || null,
    airtableMessage: typeof airtableError === 'object' ? airtableError?.message || null : airtableError
  };
}

async function findOwnedProject(projectId, userId) {
  if (!projectId || !userId) {
    return null;
  }

  try {
    // Bypass 403 permission errors from .find()
    const records = await getTable(PROJECTS_TABLE)
      .select({ maxRecords: 100 })
      .firstPage();
      
    return records.find(record =>
      String(record.id) === String(projectId) &&
      String(record.fields.UserId) === String(userId)
    ) || null;
  } catch (error) {
    console.error('[Project Lookup Error]', error.message);
    throw error;
  }
}

async function findOwnedScene(sceneId, userId) {
  if (!sceneId || !userId) {
    return null;
  }

  const scene = await getTable(SCENES_TABLE).find(sceneId);

  if (String(scene.fields.UserId) !== String(userId)) {
    return null;
  }

  return scene;
}

async function getProjectScenesRecords(projectId, userId) {
  const formula =
    `AND({UserId}='${escapeFormulaString(userId)}',` +
    `{ProjectId}='${escapeFormulaString(projectId)}')`;

  return getTable(SCENES_TABLE)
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
}

// ============================================
// CREATE SCENE
// POST /api/scenes
// ============================================

async function createScene(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const {
      projectId,
      name = '',
      description = '',
      prompt = '',
      duration = 5,
      aspectRatio = '16:9'
    } = req.body || {};

    if (!projectId) {
      return sendError(res, 400, 'Project ID is required.');
    }

    if (
      typeof description !== 'string' ||
      !description.trim() ||
      description.length > MAX_DESCRIPTION_LENGTH
    ) {
      return sendError(
        res,
        400,
        'Description is required and must not exceed 2000 characters.'
      );
    }

    if (
      typeof prompt !== 'string' ||
      !prompt.trim() ||
      prompt.length > MAX_PROMPT_LENGTH
    ) {
      return sendError(
        res,
        400,
        'Prompt is required and must not exceed 5000 characters.'
      );
    }

    const sceneDuration = Number(duration);

    if (
      !Number.isFinite(sceneDuration) ||
      sceneDuration <= 0 ||
      sceneDuration > MAX_SCENE_DURATION
    ) {
      return sendError(
        res,
        400,
        `Scene duration must be greater than 0 and no more than ${MAX_SCENE_DURATION} seconds.`
      );
    }

    const project = await findOwnedProject(projectId, userId);

    if (!project) {
      return sendError(res, 404, 'Project not found.');
    }

    const existingScenes = await getProjectScenesRecords(
      projectId,
      userId
    );

    if (existingScenes.length >= MAX_SCENES) {
      return sendError(
        res,
        400,
        `A project cannot contain more than ${MAX_SCENES} scenes.`
      );
    }

    const existingDuration = existingScenes.reduce(
      (total, scene) => (
        total + (Number(scene.fields.Duration) || 0)
      ),
      0
    );

    if (existingDuration + sceneDuration > MAX_VIDEO_DURATION) {
      return sendError(
        res,
        400,
        `The complete video cannot exceed ${MAX_VIDEO_DURATION} seconds.`
      );
    }

    const highestNumber = existingScenes.reduce(
      (highest, scene) => Math.max(
        highest,
        Number(scene.fields.SceneNumber) || 0
      ),
      0
    );

    const now = new Date().toISOString();

    const records = await getTable(SCENES_TABLE).create([
      {
        fields: {
          SceneName: name.trim() || `Scene ${highestNumber + 1}`, // Fixed: Changed 'Name' to 'SceneName'
          UserId: String(userId),
          ProjectId: String(projectId),
          SceneNumber: highestNumber + 1,
          Description: description.trim(),
          Prompt: prompt.trim(),
          Duration: sceneDuration,
          AspectRatio: aspectRatio,
          Status: 'Draft',
          CreatedAt: now,
          UpdatedAt: now
        }
      }
    ]);

    return res.status(201).json({
      success: true,
      message: 'Scene created successfully.',
      scene: formatScene(records[0])
    });

  } catch (error) {
    console.error('Create scene error:', error);

    return res.status(500).json({
      success: false,
      message: 'Unable to create scene right now.',
      debug: getAirtableErrorDetails(error)
    });
  }
}

// ============================================
// GET PROJECT SCENES
// GET /api/scenes/project/:projectId
// ============================================

async function getProjectScenes(req, res) {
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

    const records = await getProjectScenesRecords(
      projectId,
      userId
    );

    return res.status(200).json({
      success: true,
      count: records.length,
      scenes: records.map(formatScene)
    });

  } catch (error) {
    console.error('Get project scenes error:', error);

    return sendError(
      res,
      500,
      'Unable to retrieve scenes right now.'
    );
  }
}

// ============================================
// GET ONE SCENE
// GET /api/scenes/:sceneId
// ============================================

async function getScene(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const scene = await findOwnedScene(
      req.params.sceneId,
      userId
    );

    if (!scene) {
      return sendError(res, 404, 'Scene not found.');
    }

    return res.status(200).json({
      success: true,
      scene: formatScene(scene)
    });

  } catch (error) {
    console.error('Get scene error:', error);

    if (error.statusCode === 404) {
      return sendError(res, 404, 'Scene not found.');
    }

    return sendError(
      res,
      500,
      'Unable to retrieve scene right now.'
    );
  }
}

// ============================================
// UPDATE SCENE
// PUT /api/scenes/:sceneId
// ============================================

async function updateScene(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const scene = await findOwnedScene(
      req.params.sceneId,
      userId
    );

    if (!scene) {
      return sendError(res, 404, 'Scene not found.');
    }

    const {
      description,
      prompt,
      duration
    } = req.body || {};

    const updates = {};

    if (description !== undefined) {
      if (
        typeof description !== 'string' ||
        !description.trim() ||
        description.length > MAX_DESCRIPTION_LENGTH
      ) {
        return sendError(
          res,
          400,
          'Description is required and must not exceed 2000 characters.'
        );
      }

      updates.Description = description.trim();
    }

    if (prompt !== undefined) {
      if (
        typeof prompt !== 'string' ||
        !prompt.trim() ||
        prompt.length > MAX_PROMPT_LENGTH
      ) {
        return sendError(
          res,
          400,
          'Prompt is required and must not exceed 5000 characters.'
        );
      }

      updates.Prompt = prompt.trim();
    }

    if (duration !== undefined) {
      const sceneDuration = Number(duration);

      if (
        !Number.isFinite(sceneDuration) ||
        sceneDuration <= 0 ||
        sceneDuration > MAX_SCENE_DURATION
      ) {
        return sendError(
          res,
          400,
          `Scene duration must be greater than 0 and no more than ${MAX_SCENE_DURATION} seconds.`
        );
      }

      const projectScenes = await getProjectScenesRecords(
        scene.fields.ProjectId,
        userId
      );

      const otherScenesDuration = projectScenes.reduce(
        (total, record) => {
          if (record.id === scene.id) {
            return total;
          }

          return total + (Number(record.fields.Duration) || 0);
        },
        0
      );

      if (otherScenesDuration + sceneDuration > MAX_VIDEO_DURATION) {
        return sendError(
          res,
          400,
          `The complete video cannot exceed ${MAX_VIDEO_DURATION} seconds.`
        );
      }

      updates.Duration = sceneDuration;
    }

    if (Object.keys(updates).length === 0) {
      return sendError(
        res,
        400,
        'Provide at least one field to update.'
      );
    }

    updates.UpdatedAt = new Date().toISOString();

    const records = await getTable(SCENES_TABLE).update([
      {
        id: scene.id,
        fields: updates
      }
    ]);

    return res.status(200).json({
      success: true,
      message: 'Scene updated successfully.',
      scene: formatScene(records[0])
    });

  } catch (error) {
    console.error('Update scene error:', error);

    return sendError(
      res,
      500,
      'Unable to update scene right now.'
    );
  }
}

// ============================================
// DELETE SCENE
// DELETE /api/scenes/:sceneId
// ============================================

async function deleteScene(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const scene = await findOwnedScene(
      req.params.sceneId,
      userId
    );

    if (!scene) {
      return sendError(res, 404, 'Scene not found.');
    }

    await getTable(SCENES_TABLE).destroy([
      scene.id
    ]);

    return res.status(200).json({
      success: true,
      message: 'Scene deleted successfully.'
    });

  } catch (error) {
    console.error('Delete scene error:', error);

    return sendError(
      res,
      500,
      'Unable to delete scene right now.'
    );
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  createScene,
  getProjectScenes,
  getScene,
  updateScene,
  deleteScene
};