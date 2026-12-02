
'use strict';

const { getTable } = require('../config/database');

const SCENES_TABLE = 'SCENES';
const PROJECTS_TABLE = 'PROJECTS';

function getRecordValue(record, field) {
  return record.fields?.[field] ?? null;
}

function serializeScene(record) {
  return {
    id: record.id,
    userId: getRecordValue(record, 'UserId'),
    projectId: getRecordValue(record, 'ProjectId'),
    sceneNumber: getRecordValue(record, 'SceneNumber'),
    description: getRecordValue(record, 'Description'),
    prompt: getRecordValue(record, 'Prompt'),
    duration: getRecordValue(record, 'Duration'),
    status: getRecordValue(record, 'Status'),
    videoAssetId: getRecordValue(record, 'VideoAssetId'),
    createdAt: getRecordValue(record, 'CreatedAt')
  };
}

async function findUserProject(projectId, userId) {
  const records = await getTable(PROJECTS_TABLE)
    .select({
      maxRecords: 1,
      filterByFormula:
        `AND(RECORD_ID()='${String(projectId).replace(/'/g, "\\'")}', {UserId}='${String(userId).replace(/'/g, "\\'")}')`
    })
    .firstPage();

  return records[0] || null;
}

async function findProjectScene(sceneId, projectId, userId) {
  const records = await getTable(SCENES_TABLE)
    .select({
      maxRecords: 1,
      filterByFormula:
        `AND(RECORD_ID()='${String(sceneId).replace(/'/g, "\\'")}', {ProjectId}='${String(projectId).replace(/'/g, "\\'")}', {UserId}='${String(userId).replace(/'/g, "\\'")}')`
    })
    .firstPage();

  return records[0] || null;
}

async function createScene(req, res, next) {
  try {
    const { projectId, description, prompt, duration, sceneNumber } =
      req.body || {};

    if (!projectId || !description) {
      return res.status(400).json({
        success: false,
        message: 'Project ID and scene description are required.'
      });
    }

    const numericDuration = Number(duration || 5);

    if (
      !Number.isFinite(numericDuration) ||
      numericDuration < 1 ||
      numericDuration > 8.5
    ) {
      return res.status(400).json({
        success: false,
        message: 'Scene duration must be between 1 and 8.5 seconds.'
      });
    }

    const project = await findUserProject(projectId, req.user.id);

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.'
      });
    }

    const existing = await getTable(SCENES_TABLE)
      .select({
        filterByFormula:
          `{ProjectId}='${String(projectId).replace(/'/g, "\\'")}'`,
        sort: [{ field: 'SceneNumber', direction: 'desc' }],
        maxRecords: 1
      })
      .firstPage();

    const nextNumber =
      Number(sceneNumber) ||
      (Number(getRecordValue(existing[0] || {}, 'SceneNumber')) + 1) ||
      1;

    const record = await getTable(SCENES_TABLE).create({
      UserId: req.user.id,
      ProjectId: projectId,
      SceneNumber: nextNumber,
      Description: String(description).trim(),
      Prompt: prompt ? String(prompt).trim() : '',
      Duration: numericDuration,
      Status: 'Draft',
      CreatedAt: new Date().toISOString()
    });

    return res.status(201).json({
      success: true,
      message: 'Scene created.',
      data: serializeScene(record)
    });
  } catch (error) {
    next(error);
  }
}

async function getProjectScenes(req, res, next) {
  try {
    const { projectId } = req.params;

    const project = await findUserProject(projectId, req.user.id);

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.'
      });
    }

    const records = await getTable(SCENES_TABLE)
      .select({
        filterByFormula:
          `AND({ProjectId}='${String(projectId).replace(/'/g, "\\'")}', {UserId}='${String(req.user.id).replace(/'/g, "\\'")}')`,
        sort: [{ field: 'SceneNumber', direction: 'asc' }]
      })
      .all();

    return res.json({
      success: true,
      count: records.length,
      data: records.map(serializeScene)
    });
  } catch (error) {
    next(error);
  }
}

async function updateScene(req, res, next) {
  try {
    const { projectId, sceneId } = req.params;

    const scene = await findProjectScene(
      sceneId,
      projectId,
      req.user.id
    );

    if (!scene) {
      return res.status(404).json({
        success: false,
        message: 'Scene not found.'
      });
    }

    const allowedFields = {};

    if (req.body.description !== undefined) {
      if (
        typeof req.body.description !== 'string' ||
        !req.body.description.trim()
      ) {
        return res.status(400).json({
          success: false,
          message: 'Description must be a non-empty string.'
        });
      }

      allowedFields.Description = req.body.description.trim();
    }

    if (req.body.prompt !== undefined) {
      if (typeof req.body.prompt !== 'string') {
        return res.status(400).json({
          success: false,
          message: 'Prompt must be a string.'
        });
      }

      allowedFields.Prompt = req.body.prompt.trim();
    }

    if (req.body.duration !== undefined) {
      const duration = Number(req.body.duration);

      if (!Number.isFinite(duration) || duration < 1 || duration > 8.5) {
        return res.status(400).json({
          success: false,
          message: 'Duration must be between 1 and 8.5 seconds.'
        });
      }

      allowedFields.Duration = duration;
    }

    if (req.body.sceneNumber !== undefined) {
      const sceneNumber = Number(req.body.sceneNumber);

      if (!Number.isInteger(sceneNumber) || sceneNumber < 1) {
        return res.status(400).json({
          success: false,
          message: 'Scene number must be a positive integer.'
        });
      }

      allowedFields.SceneNumber = sceneNumber;
    }

    if (!Object.keys(allowedFields).length) {
      return res.status(400).json({
        success: false,
        message: 'No valid scene fields were provided.'
      });
    }

    const updated = await getTable(SCENES_TABLE).update(
      scene.id,
      allowedFields
    );

    return res.json({
      success: true,
      message: 'Scene updated.',
      data: serializeScene(updated)
    });
  } catch (error) {
    next(error);
  }
}

async function deleteScene(req, res, next) {
  try {
    const { projectId, sceneId } = req.params;

    const scene = await findProjectScene(
      sceneId,
      projectId,
      req.user.id
    );

    if (!scene) {
      return res.status(404).json({
        success: false,
        message: 'Scene not found.'
      });
    }

    await getTable(SCENES_TABLE).destroy(scene.id);

    return res.json({
      success: true,
      message: 'Scene deleted.'
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  createScene,
  getProjectScenes,
  updateScene,
  deleteScene
};
