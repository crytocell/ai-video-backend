
'use strict';

const { getTable } = require('../config/database');

const TABLE_NAME = 'GENERATION_JOBS';
const MAX_ATTEMPTS = 3;

const ALLOWED_JOB_TYPES = [
  'video',
  'voice',
  'lipsync',
  'render',
  'script'
];

const ALLOWED_STATUSES = [
  'Queued',
  'Processing',
  'Completed',
  'Failed',
  'Cancelled'
];

function getJobsTable() {
  return getTable(TABLE_NAME);
}

function parseJson(value, fallback = null) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }

  if (typeof value === 'object') {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch (error) {
    return fallback;
  }
}

function formatJob(record) {
  if (!record) return null;

  const fields = record.fields || {};

  return {
    id: record.id,
    userId: fields.UserId || null,
    projectId: fields.ProjectId || null,
    sceneId: fields.SceneId || null,
    jobType: fields.JobType || null,
    provider: fields.Provider || null,
    providerTaskId: fields.ProviderTaskId || null,
    model: fields.Model || null,
    status: fields.Status || 'Queued',
    progress: Number(fields.Progress || 0),
    attempts: Number(fields.WorkerAttempts || 0),
    payload: parseJson(fields.InputPayload, {}),
    output: parseJson(fields.OutputPayload, null),
    error: fields.Error || null,
    storageKey: fields.StorageKey || null,
    videoUrl: fields.VideoUrl || null,
    idempotencyKey: fields.IdempotencyKey || null,
    workerStartedAt: fields.WorkerStartedAt || null,
    workerHeartbeatAt: fields.WorkerHeartbeatAt || null,
    createdAt: fields.CreatedAt || record.createdTime || null,
    completedAt: fields.CompletedAt || null
  };
}

function validateJobInput(input = {}) {
  const {
    userId,
    projectId,
    jobType
  } = input;

  if (!userId) {
    throw new Error('User ID is required.');
  }

  if (!projectId) {
    throw new Error('Project ID is required.');
  }

  if (!ALLOWED_JOB_TYPES.includes(jobType)) {
    throw new Error(`Unsupported job type: ${jobType}`);
  }
}

// ============================================
// CREATE JOB
// ============================================

async function createJob(input = {}) {
  validateJobInput(input);

  const {
    userId,
    projectId,
    sceneId,
    jobType,
    provider,
    model,
    prompt,
    duration,
    aspectRatio,
    payload,
    idempotencyKey
  } = input;

  const table = getJobsTable();

  // Reuse an existing job with the same idempotency key.
  if (idempotencyKey) {
    const escaped = String(idempotencyKey).replace(/'/g, "\\'");

    const existing = await table.select({
      filterByFormula:
        `{IdempotencyKey}='${escaped}'`,
      maxRecords: 1
    }).firstPage();

    if (existing.length > 0) {
      const existingJob = formatJob(existing[0]);

      if (existingJob.userId !== userId) {
        throw new Error('Idempotency key belongs to another user.');
      }

      return existingJob;
    }
  }

  const now = new Date().toISOString();

  const fields = {
    Name: `${jobType}-${Date.now()}`,
    UserId: userId,
    ProjectId: projectId,
    JobType: jobType,
    Status: 'Queued',
    Progress: 0,
    WorkerAttempts: 0,
    InputPayload: JSON.stringify(payload || {}),
    CreatedAt: now
  };

  if (sceneId) fields.SceneId = sceneId;
  if (provider) fields.Provider = provider;
  if (model) fields.Model = model;
  if (prompt) fields.Prompt = prompt;
  if (duration !== undefined) fields.Duration = duration;
  if (aspectRatio) fields.AspectRatio = aspectRatio;
  if (idempotencyKey) fields.IdempotencyKey = idempotencyKey;

  const record = await table.create(fields);

  return formatJob(record);
}

// ============================================
// GET JOB
// ============================================

async function getJob(jobId) {
  if (!jobId) {
    throw new Error('Job ID is required.');
  }

  try {
    const record = await getJobsTable().find(jobId);
    return formatJob(record);
  } catch (error) {
    if (
      error.statusCode === 404 ||
      error.error === 'NOT_FOUND'
    ) {
      return null;
    }

    throw error;
  }
}

// ============================================
// UPDATE JOB
// ============================================

async function updateJob(jobId, updates = {}) {
  if (!jobId) {
    throw new Error('Job ID is required.');
  }

  const table = getJobsTable();
  const fields = {};

  if (updates.status !== undefined) {
    if (!ALLOWED_STATUSES.includes(updates.status)) {
      throw new Error(
        `Invalid job status: ${updates.status}`
      );
    }

    fields.Status = updates.status;

    if (
      updates.status === 'Completed' ||
      updates.status === 'Failed' ||
      updates.status === 'Cancelled'
    ) {
      fields.CompletedAt = new Date().toISOString();
    }
  }

  if (updates.progress !== undefined) {
    const progress = Number(updates.progress);

    if (
      !Number.isFinite(progress) ||
      progress < 0 ||
      progress > 100
    ) {
      throw new Error('Progress must be between 0 and 100.');
    }

    fields.Progress = progress;
  }

  if (updates.provider !== undefined) {
    fields.Provider = updates.provider || '';
  }

  if (updates.providerTaskId !== undefined) {
    fields.ProviderTaskId = updates.providerTaskId || '';
  }

  if (updates.model !== undefined) {
    fields.Model = updates.model || '';
  }

  if (updates.error !== undefined) {
    fields.Error = updates.error || '';
  }

  if (updates.storageKey !== undefined) {
    fields.StorageKey = updates.storageKey || '';
  }

  if (updates.output !== undefined) {
    fields.OutputPayload = JSON.stringify(updates.output);
  }

  if (updates.workerStartedAt !== undefined) {
    fields.WorkerStartedAt = updates.workerStartedAt;
  }

  if (updates.workerHeartbeatAt !== undefined) {
    fields.WorkerHeartbeatAt = updates.workerHeartbeatAt;
  }

  if (updates.workerAttempts !== undefined) {
    fields.WorkerAttempts = Number(updates.workerAttempts);
  }

  if (updates.videoUrl !== undefined) {
    fields.VideoUrl = updates.videoUrl || '';
  }

  if (Object.keys(fields).length === 0) {
    return getJob(jobId);
  }

  const record = await table.update(jobId, fields);

  return formatJob(record);
}

// ============================================
// GET QUEUED JOBS
// ============================================

async function getQueuedJobs(limit = 10) {
  const safeLimit = Math.max(
    1,
    Math.min(Number(limit) || 10, 100)
  );

  const records = await getJobsTable().select({
    filterByFormula: "{Status}='Queued'",
    sort: [
      {
        field: 'CreatedAt',
        direction: 'asc'
      }
    ],
    maxRecords: safeLimit
  }).all();

  return records.map(formatJob);
}

// ============================================
// INCREMENT ATTEMPT AND CLAIM JOB
// ============================================

async function incrementAttempt(jobId) {
  const job = await getJob(jobId);

  if (!job) {
    throw new Error('Job not found.');
  }

  if (job.status !== 'Queued') {
    throw new Error(
      `Cannot claim job with status ${job.status}.`
    );
  }

  if (job.attempts >= MAX_ATTEMPTS) {
    throw new Error('Maximum job attempts reached.');
  }

  const now = new Date().toISOString();

  return updateJob(jobId, {
    status: 'Processing',
    progress: Math.max(job.progress, 1),
    workerAttempts: job.attempts + 1,
    workerStartedAt: now,
    workerHeartbeatAt: now,
    error: ''
  });
}

// ============================================
// RETRY JOB
// ============================================

async function retryJob(jobId) {
  const job = await getJob(jobId);

  if (!job) {
    throw new Error('Job not found.');
  }

  if (job.status !== 'Failed') {
    throw new Error(
      'Only failed jobs can be retried.'
    );
  }

  if (job.attempts >= MAX_ATTEMPTS) {
    throw new Error('Maximum job attempts reached.');
  }

  return updateJob(jobId, {
    status: 'Queued',
    progress: 0,
    error: '',
    providerTaskId: ''
  });
}

// ============================================
// CANCEL JOB
// ============================================

async function cancelJob(jobId, userId) {
  const job = await getJob(jobId);

  if (!job) {
    throw new Error('Job not found.');
  }

  if (job.userId !== userId) {
    const error = new Error(
      'You do not have permission to cancel this job.'
    );

    error.statusCode = 403;
    throw error;
  }

  if (
    job.status === 'Completed' ||
    job.status === 'Failed' ||
    job.status === 'Cancelled'
  ) {
    throw new Error(
      `Cannot cancel a job with status ${job.status}.`
    );
  }

  return updateJob(jobId, {
    status: 'Cancelled',
    error: 'Cancelled by user.'
  });
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  MAX_ATTEMPTS,
  ALLOWED_JOB_TYPES,
  ALLOWED_STATUSES,
  createJob,
  getJob,
  updateJob,
  getQueuedJobs,
  incrementAttempt,
  retryJob,
  cancelJob,
  formatJob
};
