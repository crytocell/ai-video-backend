'use strict';

const { getTable } = require('../config/database');

const PROJECTS_TABLE = 'PROJECTS';
const SCENES_TABLE = 'SCENES';
const JOBS_TABLE = 'GENERATION_JOBS';

const MAX_PROMPT_LENGTH = 5000;
const MAX_SCENE_DURATION = 8.5;
const MAX_VIDEO_DURATION = 30;
const MAX_SCENES = 10;

const ALLOWED_ASPECT_RATIOS = ['16:9', '9:16', '1:1'];

// ============================================
// HELPERS
// ============================================

function getUserId(req) {
  return req.user?.id || req.user?.userId || req.user?.user_id || null;
}

function escapeFormulaValue(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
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
    status: field(record, 'Status'),
    createdAt: field(record, 'CreatedAt')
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

async function findUserProject(projectId, userId) {
  const records = await getTable(PROJECTS_TABLE).select({ maxRecords: 100 }).firstPage();
  return records.find(r => String(r.id) === String(projectId) && String(field(r, 'UserId')) === String(userId)) || null;
}

async function findUserScene(sceneId, projectId, userId) {
  const formula = `AND({UserId}='${escapeFormulaValue(userId)}', {ProjectId}='${escapeFormulaValue(projectId)}')`;
  const records = await getTable(SCENES_TABLE).select({ filterByFormula: formula, pageSize: 100 }).all();
  return records.find(r => String(r.id) === String(sceneId)) || null;
}

async function getProjectScenes(projectId, userId) {
  const formula = `AND({UserId}='${escapeFormulaValue(userId)}', {ProjectId}='${escapeFormulaValue(projectId)}')`;
  return getTable(SCENES_TABLE).select({ filterByFormula: formula, pageSize: 100 }).all();
}

// ============================================
// GENERATE VIDEO
// ============================================

async function generateVideo(req, res, next) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ success: false, message: 'Authentication required.' });

    const { projectId, sceneId, prompt, duration, aspectRatio } = req.body || {};

    if (!projectId || !sceneId || !prompt) {
      return res.status(400).json({ success: false, message: 'Project ID, scene ID, and prompt are required.' });
    }

    const cleanPrompt = prompt.trim();
    const numericDuration = Number(duration ?? 5);
    const ratio = aspectRatio || '16:9';

    const project = await findUserProject(projectId, userId);
    if (!project) return res.status(404).json({ success: false, message: 'Project not found.' });

    const scene = await findUserScene(sceneId, projectId, userId);
    if (!scene) return res.status(404).json({ success: false, message: 'Scene not found in this project.' });

    const projectScenes = await getProjectScenes(projectId, userId);
    const otherScenesDuration = projectScenes.reduce((total, s) => {
      if (s.id === scene.id) return total;
      return total + (Number(field(s, 'Duration')) || 0);
    }, 0);

    if (otherScenesDuration + numericDuration > MAX_VIDEO_DURATION) {
      return res.status(400).json({ success: false, message: `The complete video cannot exceed ${MAX_VIDEO_DURATION} seconds.` });
    }

    const createdAt = new Date().toISOString();

    // Only sending essential fields to prevent 403 errors from missing columns
    const jobFields = {
      UserId: String(userId),
      ProjectId: String(projectId),
      SceneId: String(scene.id),
      JobType: 'video',
      Status: 'Queued',
      CreatedAt: createdAt
    };

    const job = await getTable(JOBS_TABLE).create(jobFields);

    await getTable(SCENES_TABLE).update(scene.id, { Status: 'Queued' });

    return res.status(202).json({
      success: true,
      message: 'Video generation request added to the queue.',
      data: serializeJob(job)
    });

  } catch (error) {
    console.error('Generate video error:', error);
    return res.status(500).json({
      success: false,
      message: 'You are not authorized to perform this operation',
      debug: getAirtableErrorDetails(error)
    });
  }
}

// ============================================
// GET VIDEO JOB
// ============================================

async function getVideoJob(req, res, next) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ success: false, message: 'Authentication required.' });

    const formula = `{UserId}='${escapeFormulaValue(userId)}'`;
    const records = await getTable(JOBS_TABLE).select({ filterByFormula: formula, pageSize: 100 }).all();
    const job = records.find(r => String(r.id) === String(req.params.jobId));

    if (!job) return res.status(404).json({ success: false, message: 'Generation job not found.' });

    return res.json({ success: true, data: serializeJob(job) });
  } catch (error) {
    next(error);
  }
}

// ============================================
// GET PROJECT VIDEO JOBS
// ============================================

async function getProjectVideoJobs(req, res, next) {
  try {
    const userId = getUserId(req);
    const { projectId } = req.params;
    if (!userId) return res.status(401).json({ success: false, message: 'Authentication required.' });

    const project = await findUserProject(projectId, userId);
    if (!project) return res.status(404).json({ success: false, message: 'Project not found.' });

    const formula = `AND({UserId}='${escapeFormulaValue(userId)}', {ProjectId}='${escapeFormulaValue(projectId)}', {JobType}='video')`;
    const records = await getTable(JOBS_TABLE).select({ filterByFormula: formula, maxRecords: 100 }).all();

    return res.json({ success: true, count: records.length, data: records.map(serializeJob) });
  } catch (error) {
    next(error);
  }
}

// ============================================
// CANCEL VIDEO JOB
// ============================================

async function cancelVideoJob(req, res, next) {
  try {
    const userId = getUserId(req);
    if (!userId) return res.status(401).json({ success: false, message: 'Authentication required.' });

    const formula = `{UserId}='${escapeFormulaValue(userId)}'`;
    const records = await getTable(JOBS_TABLE).select({ filterByFormula: formula, pageSize: 100 }).all();
    const job = records.find(r => String(r.id) === String(req.params.jobId));

    if (!job) return res.status(404).json({ success: false, message: 'Generation job not found.' });
    if (field(job, 'Status') !== 'Queued') return res.status(409).json({ success: false, message: 'Only queued jobs can be cancelled.' });

    const updated = await getTable(JOBS_TABLE).update(job.id, {
      Status: 'Cancelled',
      CompletedAt: new Date().toISOString()
    });

    return res.json({ success: true, message: 'Queued generation job cancelled.', data: serializeJob(updated) });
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