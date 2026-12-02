
'use strict';

const { getTable } = require('../config/database');

const PROJECTS_TABLE = 'PROJECTS';
const SCENES_TABLE = 'SCENES';
const JOBS_TABLE = 'GENERATION_JOBS';

const MAX_PROMPT_LENGTH = 5000;
const MAX_SCENE_DURATION = 8.5;
const ALLOWED_ASPECT_RATIOS = ['16:9', '9:16', '1:1'];

function escapeFormulaValue(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function field(record, name) {
  return record.fields?.[name] ?? null;
}

function serializeJob(record) {
  return {
    id: record.id,
    userId: field(record, 'UserId'),
    projectId: field(record, 'ProjectId'),
    sceneId: field(record, 'SceneId'),
    jobType: field(record, 'JobType'),
    provider: field(record, 'Provider'),
    model: field(record, 'Model'),
    status: field(record, 'Status'),
    progress: field(record, 'Progress') || 0,
    error: field(record, 'Error'),
    storageKey: field(record, 'StorageKey'),
    videoUrl: field(record, 'VideoUrl'),
    createdAt: field(record, 'CreatedAt'),
    completedAt: field(record, 'CompletedAt')
  };
}

async function findUserProject(projectId, userId) {
  const formula =
    `AND(RECORD_ID()='${escapeFormulaValue(projectId)}', ` +
    `{UserId}='${escapeFormulaValue(userId)}')`;

  const records = await getTable(PROJECTS_TABLE)
    .select({ filterByFormula: formula, maxRecords: 1 })
    .firstPage();

  return records[0] || null;
}

async function findUserScene(sceneId, projectId, userId) {
  const formula =
    `AND(RECORD_ID()='${escapeFormulaValue(sceneId)}', ` +
    `{ProjectId}='${escapeFormulaValue(projectId)}', ` +
    `{UserId}='${escapeFormulaValue(userId)}')`;

  const records = await getTable(SCENES_TABLE)
    .select({ filterByFormula: formula, maxRecords: 1 })
    .firstPage();

  return records[0] || null;
}

async function findUserJob(jobId, userId) {
  const formula =
    `AND(RECORD_ID()='${escapeFormulaValue(jobId)}', ` +
    `{UserId}='${escapeFormulaValue(userId)}')`;

  const records = await getTable(JOBS_TABLE)
    .select({ filterByFormula: formula, maxRecords: 1 })
    .firstPage();

  return records[0] || null;
}

async function generateVideo(req, res, next) {
  try {
    const {
      projectId,
      sceneId,
      prompt,
      duration,
      aspectRatio
    } = req.body || {};

    if (!projectId || !sceneId || !prompt) {
      return res.status(400).json({
        success: false,
        message: 'Project ID, scene ID, and prompt are required.'
      });
    }

    if (typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Prompt must be a non-empty string.'
      });
    }

    if (prompt.trim().length > MAX_PROMPT_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `Prompt cannot exceed ${MAX_PROMPT_LENGTH} characters.`
      });
    }

    const numericDuration = Number(duration || 5);
    const ratio = aspectRatio || '16:9';

    if (
      !Number.isFinite(numericDuration) ||
      numericDuration < 1 ||
      numericDuration > MAX_SCENE_DURATION
    ) {
      return res.status(400).json({
        success: false,
        message: `Scene duration must be between 1 and ${MAX_SCENE_DURATION} seconds.`
      });
    }

    if (!ALLOWED_ASPECT_RATIOS.includes(ratio)) {
      return res.status(400).json({
        success: false,
        message: 'Unsupported aspect ratio.'
      });
    }

    const project = await findUserProject(projectId, req.user.id);

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.'
      });
    }

    const scene = await findUserScene(
      sceneId,
      projectId,
      req.user.id
    );

    if (!scene) {
      return res.status(404).json({
        success: false,
        message: 'Scene not found in this project.'
      });
    }

    const idempotencyKey =
      req.get('Idempotency-Key') ||
      req.body.idempotencyKey ||
      null;

    if (idempotencyKey) {
      if (
        typeof idempotencyKey !== 'string' ||
        idempotencyKey.length > 128
      ) {
        return res.status(400).json({
          success: false,
          message: 'Idempotency key must be 128 characters or fewer.'
        });
      }

      const duplicateFormula =
        `AND({UserId}='${escapeFormulaValue(req.user.id)}', ` +
        `{IdempotencyKey}='${escapeFormulaValue(idempotencyKey)}')`;

      const duplicates = await getTable(JOBS_TABLE)
        .select({
          filterByFormula: duplicateFormula,
          maxRecords: 1
        })
        .firstPage();

      if (duplicates.length) {
        return res.status(200).json({
          success: true,
          message: 'This request has already been submitted.',
          data: serializeJob(duplicates[0])
        });
      }
    }

    const createdAt = new Date().toISOString();

    const inputPayload = {
      prompt: prompt.trim(),
      duration: numericDuration,
      aspectRatio: ratio,
      projectId,
      sceneId
    };

    const jobFields = {
      Name: `Video generation - ${scene.id}`,
      UserId: req.user.id,
      ProjectId: projectId,
      SceneId: scene.id,
      JobType: 'video',
      Provider: 'auto',
      Model: 'auto',
      Prompt: prompt.trim(),
      Duration: numericDuration,
      AspectRatio: ratio,
      Status: 'Queued',
      Progress: 0,
      WorkerAttempts: 0,
      InputPayload: JSON.stringify(inputPayload),
      CreatedAt: createdAt
    };

    if (idempotencyKey) {
      jobFields.IdempotencyKey = idempotencyKey;
    }

    const job = await getTable(JOBS_TABLE).create(jobFields);

    await getTable(SCENES_TABLE).update(scene.id, {
      Status: 'Queued'
    });

    return res.status(202).json({
      success: true,
      message: 'Video generation request added to the queue.',
      data: serializeJob(job)
    });
  } catch (error) {
    next(error);
  }
}

async function getVideoJob(req, res, next) {
  try {
    const job = await findUserJob(req.params.jobId, req.user.id);

    if (!job) {
      return res.status(404).json({
        success: false,
        message: 'Generation job not found.'
      });
    }

    return res.json({
      success: true,
      data: serializeJob(job)
    });
  } catch (error) {
    next(error);
  }
}

async function getProjectVideoJobs(req, res, next) {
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
      `{ProjectId}='${escapeFormulaValue(projectId)}', ` +
      `{JobType}='video')`;

    const records = await getTable(JOBS_TABLE)
      .select({
        filterByFormula: formula,
        sort: [{ field: 'CreatedAt', direction: 'desc' }],
        maxRecords: 100
      })
      .all();

    return res.json({
      success: true,
      count: records.length,
      data: records.map(serializeJob)
    });
  } catch (error) {
    next(error);
  }
}

async function cancelVideoJob(req, res, next) {
  try {
    const job = await findUserJob(req.params.jobId, req.user.id);

    if (!job) {
      return res.status(404).json({
        success: false,
        message: 'Generation job not found.'
      });
    }

    const status = field(job, 'Status');

    if (status !== 'Queued') {
      return res.status(409).json({
        success: false,
        message: 'Only queued jobs can be cancelled.'
      });
    }

    const updated = await getTable(JOBS_TABLE).update(job.id, {
      Status: 'Cancelled',
      CompletedAt: new Date().toISOString()
    });

    return res.json({
      success: true,
      message: 'Queued generation job cancelled.',
      data: serializeJob(updated)
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  generateVideo,
  getVideoJob,
  getProjectVideoJobs,
  cancelVideoJob
};
