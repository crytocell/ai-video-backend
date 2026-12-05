'use strict';

const { getTable } = require('../config/database');

const PROJECTS_TABLE = 'PROJECTS';
const SCENES_TABLE = 'SCENES';
const JOBS_TABLE = 'GENERATION_JOBS';

const MAX_PROMPT_LENGTH = 5000;
const MAX_SCENE_DURATION = 8.5;
const MAX_VIDEO_DURATION = 30;
const MAX_SCENES = 10;

const ALLOWED_ASPECT_RATIOS = [
  '16:9',
  '9:16',
  '1:1'
];

// ============================================
// HELPERS
// ============================================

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
  // Bypass RECORD_ID() permissions by fetching and searching in JS
  const records = await getTable(PROJECTS_TABLE)
    .select({ maxRecords: 100 })
    .firstPage();

  const project = records.find(record => 
    String(record.id) === String(projectId) && 
    String(field(record, 'UserId')) === String(userId)
  );

  if (!project) return null;

  if (String(field(project, 'Status') || 'Active').toLowerCase() !== 'active') {
    return null;
  }

  return project;
}

async function findUserScene(sceneId, projectId, userId) {
  const formula =
    `AND({UserId}='${escapeFormulaValue(userId)}', ` +
    `{ProjectId}='${escapeFormulaValue(projectId)}')`;

  const records = await getTable(SCENES_TABLE)
    .select({
      filterByFormula: formula,
      pageSize: 100
    })
    .all();

  return records.find(record => String(record.id) === String(sceneId)) || null;
}

async function findUserJob(jobId, userId) {
  const formula = `{UserId}='${escapeFormulaValue(userId)}'`;

  const records = await getTable(JOBS_TABLE)
    .select({
      filterByFormula: formula,
      pageSize: 100
    })
    .all();

  return records.find(record => String(record.id) === String(jobId)) || null;
}

async function getProjectScenes(projectId, userId) {
  const formula =
    `AND({UserId}='${escapeFormulaValue(userId)}', ` +
    `{ProjectId}='${escapeFormulaValue(projectId)}')`;

  return getTable(SCENES_TABLE)
    .select({
      filterByFormula: formula,
      fields: [
        'UserId',
        'ProjectId',
        'SceneNumber',
        'Duration'
      ],
      pageSize: 100
    })
    .all();
}

async function findIdempotentJob(idempotencyKey, userId) {
  const formula = `{UserId}='${escapeFormulaValue(userId)}'`;

  const records = await getTable(JOBS_TABLE)
    .select({
      filterByFormula: formula,
      pageSize: 100
    })
    .all();

  return records.find(record => String(field(record, 'IdempotencyKey')) === String(idempotencyKey)) || null;
}

function matchesGenerationRequest(
  existingJob,
  {
    projectId,
    sceneId,
    prompt,
    duration,
    aspectRatio
  }
) {
  const payloadValue = field(existingJob, 'InputPayload');

  let payload = {};

  try {
    payload = typeof payloadValue === 'string'
      ? JSON.parse(payloadValue)
      : payloadValue || {};
  } catch {
    return false;
  }

  return (
    String(field(existingJob, 'ProjectId')) === String(projectId) &&
    String(field(existingJob, 'SceneId')) === String(sceneId) &&
    String(payload.prompt || field(existingJob, 'Prompt') || '').trim() === prompt &&
    Number(payload.duration || field(existingJob, 'Duration')) === duration &&
    String(payload.aspectRatio || field(existingJob, 'AspectRatio') || '16:9') === aspectRatio
  );
}

// ============================================
// GENERATE VIDEO
// POST /api/videos/generate
// ============================================

async function generateVideo(req, res, next) {
  try {
    const userId = req.user?.id || req.user?.userId || req.user?.user_id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required.'
      });
    }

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

    if (
      typeof prompt !== 'string' ||
      !prompt.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: 'Prompt must be a non-empty string.'
      });
    }

    const cleanPrompt = prompt.trim();

    if (cleanPrompt.length > MAX_PROMPT_LENGTH) {
      return res.status(400).json({
        success: false,
        message: `Prompt cannot exceed ${MAX_PROMPT_LENGTH} characters.`
      });
    }

    const numericDuration = Number(duration ?? 5);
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

    // Verify project ownership.
    const project = await findUserProject(
      projectId,
      userId
    );

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.'
      });
    }

    // Verify scene ownership and project association.
    const scene = await findUserScene(
      sceneId,
      projectId,
      userId
    );

    if (!scene) {
      return res.status(404).json({
        success: false,
        message: 'Scene not found in this project.'
      });
    }

    // Check the complete project duration.
    const projectScenes = await getProjectScenes(
      projectId,
      userId
    );

    if (projectScenes.length > MAX_SCENES) {
      return res.status(400).json({
        success: false,
        message: `A project cannot contain more than ${MAX_SCENES} scenes.`
      });
    }

    const otherScenesDuration = projectScenes.reduce(
      (total, projectScene) => {
        if (projectScene.id === scene.id) {
          return total;
        }

        return total + (
          Number(field(projectScene, 'Duration')) || 0
        );
      },
      0
    );

    if (
      otherScenesDuration + numericDuration >
      MAX_VIDEO_DURATION
    ) {
      return res.status(400).json({
        success: false,
        message: `The complete video cannot exceed ${MAX_VIDEO_DURATION} seconds.`
      });
    }

    // Validate optional idempotency key.
    const idempotencyKey =
      req.get('Idempotency-Key') ||
      req.body?.idempotencyKey ||
      null;

    if (idempotencyKey !== null) {
      if (
        typeof idempotencyKey !== 'string' ||
        !idempotencyKey.trim() ||
        idempotencyKey.length > 128
      ) {
        return res.status(400).json({
          success: false,
          message: 'Idempotency key must be a non-empty string of 128 characters or fewer.'
        });
      }

      const existingJob = await findIdempotentJob(
        idempotencyKey,
        userId
      );

      if (existingJob) {
        if (
          !matchesGenerationRequest(existingJob, {
            projectId,
            sceneId,
            prompt: cleanPrompt,
            duration: numericDuration,
            aspectRatio: ratio
          })
        ) {
          return res.status(409).json({
            success: false,
            message: 'This idempotency key has already been used for a different generation request.'
          });
        }

        return res.status(200).json({
          success: true,
          message: 'This request has already been submitted.',
          data: serializeJob(existingJob)
        });
      }
    }

    const createdAt = new Date().toISOString();

    const inputPayload = {
      prompt: cleanPrompt,
      duration: numericDuration,
      aspectRatio: ratio,
      projectId,
      sceneId
    };

    const jobFields = {
      Name: `Video generation - ${scene.id}`,
      UserId: userId,
      ProjectId: projectId,
      SceneId: scene.id,
      JobType: 'video',
      Provider: 'auto',
      Model: 'auto',
      Prompt: cleanPrompt,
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

// ============================================
// GET VIDEO JOB
// GET /api/videos/jobs/:jobId
// ============================================

async function getVideoJob(req, res, next) {
  try {
    const userId = req.user?.id || req.user?.userId || req.user?.user_id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required.'
      });
    }

    const job = await findUserJob(
      req.params.jobId,
      userId
    );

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

// ============================================
// GET PROJECT VIDEO JOBS
// GET /api/videos/project/:projectId/jobs
// ============================================

async function getProjectVideoJobs(req, res, next) {
  try {
    const userId = req.user?.id || req.user?.userId || req.user?.user_id;
    const { projectId } = req.params;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required.'
      });
    }

    const project = await findUserProject(
      projectId,
      userId
    );

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.'
      });
    }

    const formula =
      `AND({UserId}='${escapeFormulaValue(userId)}', ` +
      `{ProjectId}='${escapeFormulaValue(projectId)}', ` +
      `{JobType}='video')`;

    const records = await getTable(JOBS_TABLE)
      .select({
        filterByFormula: formula,
        sort: [
          {
            field: 'CreatedAt',
            direction: 'desc'
          }
        ],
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

// ============================================
// CANCEL VIDEO JOB
// DELETE /api/videos/jobs/:jobId
// ============================================

async function cancelVideoJob(req, res, next) {
  try {
    const userId = req.user?.id || req.user?.userId || req.user?.user_id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required.'
      });
    }

    const job = await findUserJob(
      req.params.jobId,
      userId
    );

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

// ============================================
// EXPORTS
// ============================================

module.exports = {
  generateVideo,
  getVideoJob,
  getProjectVideoJobs,
  cancelVideoJob
};