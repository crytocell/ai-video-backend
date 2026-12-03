
'use strict';

const {
  getTable,
  TABLES
} = require('../config/database');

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

// ============================================
// TABLE
// ============================================

function getJobsTable() {
  return getTable(TABLES.GENERATION_JOBS);
}

// ============================================
// JSON HELPERS
// ============================================

function parseJson(value, fallback = null) {
  if (value === null || value === undefined || value === '') {
    return fallback;
  }

  if (typeof value === 'object') {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function serializeJson(value) {
  if (value === undefined) return undefined;
  if (value === null) return '';
  return JSON.stringify(value);
}

// ============================================
// JOB FORMATTER
// ============================================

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
    progress: Number(fields.Progress) || 0,

    attempts: Number(fields.WorkerAttempts) || 0,

    payload: parseJson(fields.InputPayload, {}),
    output: parseJson(fields.OutputPayload, null),

    error: fields.Error || null,

    storageKey: fields.StorageKey || null,
    videoUrl: fields.VideoUrl || null,

    idempotencyKey: fields.IdempotencyKey || null,

    workerStartedAt: fields.WorkerStartedAt || null,
    workerHeartbeatAt: fields.WorkerHeartbeatAt || null,

    createdAt: fields.CreatedAt || null,
    completedAt: fields.CompletedAt || null
  };
}

// ============================================
// VALIDATION
// ============================================

function validateJobType(jobType) {
  if (!ALLOWED_JOB_TYPES.includes(jobType)) {
    throw new Error(`Unsupported job type: ${jobType}`);
  }
}

function validateStatus(status) {
  if (!ALLOWED_STATUSES.includes(status)) {
    throw new Error(`Unsupported job status: ${status}`);
  }
}

function validateJobId(jobId) {
  if (
    typeof jobId !== 'string' ||
    !jobId.trim()
  ) {
    throw new Error('Job ID is required.');
  }
}

// ============================================
// CREATE JOB
// ============================================

async function createJob(input = {}) {
  const {
    userId,
    projectId = null,
    sceneId = null,
    jobType,
    provider = null,
    model = null,
    payload = {},
    idempotencyKey = null
  } = input;

  if (!userId) {
    throw new Error('User ID is required.');
  }

  validateJobType(jobType);

  const now = new Date().toISOString();

  const fields = {
    Name: `${jobType}-${Date.now()}`,
    UserId: String(userId),
    JobType: jobType,
    Status: 'Queued',
    Progress: 0,
    WorkerAttempts: 0,
    InputPayload: serializeJson(payload),
    CreatedAt: now
  };

  if (projectId) fields.ProjectId = String(projectId);
  if (sceneId) fields.SceneId = String(sceneId);
  if (provider) fields.Provider = provider;
  if (model) fields.Model = model;
  if (idempotencyKey) {
    fields.IdempotencyKey = String(idempotencyKey);
  }

  const record = await getJobsTable().create(fields);

  return formatJob(record);
}

// ============================================
// GET ONE JOB
// ============================================

async function getJob(jobId) {
  validateJobId(jobId);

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

const UPDATE_FIELD_MAP = {
  userId: 'UserId',
  projectId: 'ProjectId',
  sceneId: 'SceneId',

  jobType: 'JobType',

  provider: 'Provider',
  providerTaskId: 'ProviderTaskId',
  model: 'Model',

  status: 'Status',
  progress: 'Progress',

  attempts: 'WorkerAttempts',

  error: 'Error',

  storageKey: 'StorageKey',
  videoUrl: 'VideoUrl',

  workerStartedAt: 'WorkerStartedAt',
  workerHeartbeatAt: 'WorkerHeartbeatAt',

  completedAt: 'CompletedAt'
};

async function updateJob(jobId, updates = {}) {
  validateJobId(jobId);

  if (!updates || typeof updates !== 'object') {
    throw new Error('Job updates must be an object.');
  }

  const fields = {};

  for (const [key, airtableField] of Object.entries(UPDATE_FIELD_MAP)) {
    if (Object.prototype.hasOwnProperty.call(updates, key)) {
      fields[airtableField] = updates[key] ?? '';
    }
  }

  if (Object.prototype.hasOwnProperty.call(updates, 'payload')) {
    fields.InputPayload = serializeJson(updates.payload);
  }

  if (Object.prototype.hasOwnProperty.call(updates, 'output')) {
    fields.OutputPayload = serializeJson(updates.output);
  }

  if (Object.prototype.hasOwnProperty.call(updates, 'idempotencyKey')) {
    fields.IdempotencyKey = updates.idempotencyKey || '';
  }

  if (Object.prototype.hasOwnProperty.call(updates, 'status')) {
    validateStatus(updates.status);

    if (
      updates.status === 'Completed' &&
      !Object.prototype.hasOwnProperty.call(updates, 'completedAt')
    ) {
      fields.CompletedAt = new Date().toISOString();
    }
  }

  if (
    Object.prototype.hasOwnProperty.call(updates, 'progress')
  ) {
    const progress = Number(updates.progress);

    if (!Number.isFinite(progress) || progress < 0 || progress > 100) {
      throw new Error('Job progress must be between 0 and 100.');
    }

    fields.Progress = progress;
  }

  if (Object.keys(fields).length === 0) {
    return getJob(jobId);
  }

  const record = await getJobsTable().update(jobId, fields);

  return formatJob(record);
}

// ============================================
// GET QUEUED JOBS
// ============================================

async function getQueuedJobs(limit = 10) {
  const maxRecords = Math.min(
    100,
    Math.max(1, Math.floor(Number(limit) || 10))
  );

  const records = await getJobsTable()
    .select({
      filterByFormula: "{Status}='Queued'",
      maxRecords,
      sort: [
        {
          field: 'CreatedAt',
          direction: 'asc'
        }
      ]
    })
    .all();

  return records.map(formatJob);
}

// ============================================
// INCREMENT ATTEMPT
// ============================================

async function incrementAttempt(jobId) {
  const job = await getJob(jobId);

  if (!job) {
    throw new Error('Job not found.');
  }

  if (job.status !== 'Queued') {
    throw new Error('Only queued jobs can be started.');
  }

  if (job.attempts >= MAX_ATTEMPTS) {
    const error = new Error(
      'Maximum job attempts reached.'
    );

    error.statusCode = 409;
    throw error;
  }

  const now = new Date().toISOString();

  const updated = await updateJob(jobId, {
    status: 'Processing',
    attempts: job.attempts + 1,
    workerStartedAt: now,
    workerHeartbeatAt: now,
    error: null
  });

  return updated;
}

// ============================================
// RETRY FAILED JOB
// ============================================

async function retryJob(jobId) {
  const job = await getJob(jobId);

  if (!job) {
    throw new Error('Job not found.');
  }

  if (job.status !== 'Failed') {
    throw new Error('Only failed jobs can be retried.');
  }

  if (job.attempts >= MAX_ATTEMPTS) {
    throw new Error('Maximum job attempts reached.');
  }

  const updated = await updateJob(jobId, {
    status: 'Queued',
    progress: 0,
    error: null,
    providerTaskId: null,
    workerStartedAt: null,
    workerHeartbeatAt: null,
    completedAt: null
  });

  return updated;
}

// ============================================
// CANCEL JOB
// ============================================

async function cancelJob(jobId) {
  const job = await getJob(jobId);

  if (!job) {
    throw new Error('Job not found.');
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
    error: 'Job cancelled by user.'
  });
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  MAX_ATTEMPTS,
  ALLOWED_JOB_TYPES,
  ALLOWED_STATUSES,

  formatJob,

  createJob,
  getJob,
  updateJob,
  getQueuedJobs,

  incrementAttempt,
  retryJob,
  cancelJob
};
