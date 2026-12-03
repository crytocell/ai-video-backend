
'use strict';

const { getTable, TABLES } = require('../config/database');

const JOB_TYPES = [
  'video',
  'voice',
  'lipsync',
  'render',
  'script'
];

const JOB_STATUSES = [
  'Queued',
  'Processing',
  'Completed',
  'Failed',
  'Cancelled'
];

const MAX_WORKER_ATTEMPTS = 3;

function getJobsTable() {
  return getTable(TABLES.GENERATION_JOBS);
}

function parseJSON(value, fallback = {}) {
  if (!value) return fallback;

  if (typeof value === 'object') {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function escapeFormulaValue(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function formatJob(record) {
  if (!record) return null;

  const fields = record.fields || {};

  return {
    id: record.id,
    name: fields.Name || '',
    userId: fields.UserId || '',
    projectId: fields.ProjectId || null,
    sceneId: fields.SceneId || null,
    jobType: fields.JobType || '',
    provider: fields.Provider || null,
    providerTaskId: fields.ProviderTaskId || null,
    model: fields.Model || null,
    prompt: fields.Prompt || '',
    duration: Number(fields.Duration || 0),
    aspectRatio: fields.AspectRatio || '16:9',
    status: fields.Status || 'Queued',
    progress: Number(fields.Progress || 0),
    workerAttempts: Number(fields.WorkerAttempts || 0),
    inputPayload: parseJSON(fields.InputPayload),
    outputPayload: parseJSON(fields.OutputPayload),
    error: fields.Error || null,
    storageKey: fields.StorageKey || null,
    videoUrl: fields.VideoUrl || null,
    idempotencyKey: fields.IdempotencyKey || null,
    createdAt: fields.CreatedAt || null,
    workerStartedAt: fields.WorkerStartedAt || null,
    workerHeartbeatAt: fields.WorkerHeartbeatAt || null,
    completedAt: fields.CompletedAt || null
  };
}

function validateJobInput(input) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    throw new Error('Job input is required.');
  }

  if (!input.userId) {
    throw new Error('User ID is required.');
  }

  if (!JOB_TYPES.includes(input.jobType)) {
    throw new Error('Unsupported job type.');
  }

  if (
    input.duration !== undefined &&
    (
      !Number.isFinite(Number(input.duration)) ||
      Number(input.duration) <= 0
    )
  ) {
    throw new Error('Invalid job duration.');
  }

  return true;
}

function buildCreateFields(input) {
  const now = new Date().toISOString();

  const fields = {
    Name: input.name || `${input.jobType} job`,
    UserId: String(input.userId),
    JobType: input.jobType,
    Status: 'Queued',
    Progress: 0,
    WorkerAttempts: 0,
    InputPayload: JSON.stringify(input.inputPayload || {}),
    OutputPayload: JSON.stringify({}),
    CreatedAt: now
  };

  if (input.projectId) {
    fields.ProjectId = String(input.projectId);
  }

  if (input.sceneId) {
    fields.SceneId = String(input.sceneId);
  }

  if (input.provider) {
    fields.Provider = String(input.provider);
  }

  if (input.model) {
    fields.Model = String(input.model);
  }

  if (input.prompt !== undefined) {
    fields.Prompt = String(input.prompt);
  }

  if (input.duration !== undefined) {
    fields.Duration = Number(input.duration);
  }

  if (input.aspectRatio) {
    fields.AspectRatio = String(input.aspectRatio);
  }

  if (input.idempotencyKey) {
    fields.IdempotencyKey = String(input.idempotencyKey);
  }

  return fields;
}

async function createJob(input) {
  validateJobInput(input);

  const table = getJobsTable();

  if (input.idempotencyKey) {
    const key = escapeFormulaValue(input.idempotencyKey);

    const existing = await table.select({
      filterByFormula: `{IdempotencyKey}='${key}'`,
      maxRecords: 1
    }).firstPage();

    if (existing.length) {
      return formatJob(existing[0]);
    }
  }

  const record = await table.create(
    buildCreateFields(input)
  );

  return formatJob(record);
}

async function getJob(jobId) {
  if (!jobId) {
    throw new Error('Job ID is required.');
  }

  const record = await getJobsTable().find(jobId);

  return formatJob(record);
}

function buildUpdateFields(updates) {
  const fields = {};

  const mapping = {
    name: 'Name',
    userId: 'UserId',
    projectId: 'ProjectId',
    sceneId: 'SceneId',
    jobType: 'JobType',
    provider: 'Provider',
    providerTaskId: 'ProviderTaskId',
    model: 'Model',
    prompt: 'Prompt',
    duration: 'Duration',
    aspectRatio: 'AspectRatio',
    status: 'Status',
    progress: 'Progress',
    workerAttempts: 'WorkerAttempts',
    error: 'Error',
    storageKey: 'StorageKey',
    videoUrl: 'VideoUrl',
    idempotencyKey: 'IdempotencyKey',
    workerStartedAt: 'WorkerStartedAt',
    workerHeartbeatAt: 'WorkerHeartbeatAt',
    completedAt: 'CompletedAt'
  };

  for (const [key, field] of Object.entries(mapping)) {
    if (updates[key] !== undefined) {
      fields[field] =
        updates[key] === null ? '' : updates[key];
    }
  }

  if (updates.inputPayload !== undefined) {
    fields.InputPayload = JSON.stringify(
      updates.inputPayload || {}
    );
  }

  if (updates.outputPayload !== undefined) {
    fields.OutputPayload = JSON.stringify(
      updates.outputPayload || {}
    );
  }

  return fields;
}

async function updateJob(jobId, updates = {}) {
  if (!jobId) {
    throw new Error('Job ID is required.');
  }

  if (
    !updates ||
    typeof updates !== 'object' ||
    Array.isArray(updates)
  ) {
    throw new Error('Job updates must be an object.');
  }

  if (
    updates.status &&
    !JOB_STATUSES.includes(updates.status)
  ) {
    throw new Error('Invalid job status.');
  }

  const fields = buildUpdateFields(updates);

  if (Object.keys(fields).length === 0) {
    return getJob(jobId);
  }

  const record = await getJobsTable().update(
    jobId,
    fields
  );

  return formatJob(record);
}

async function getQueuedJobs(limit = 10) {
  const safeLimit = Math.max(
    1,
    Math.min(Number(limit) || 10, 100)
  );

  const records = await getJobsTable().select({
    filterByFormula: `{Status}='Queued'`,
    sort: [
      {
        field: 'CreatedAt',
        direction: 'asc'
      }
    ],
    maxRecords: safeLimit
  }).firstPage();

  return records.map(formatJob);
}

async function incrementAttempt(jobId) {
  const job = await getJob(jobId);

  if (!job) {
    throw new Error('Job not found.');
  }

  if (job.status !== 'Queued') {
    throw new Error('Only queued jobs can be started.');
  }

  if (job.workerAttempts >= MAX_WORKER_ATTEMPTS) {
    await updateJob(jobId, {
      status: 'Failed',
      error: 'Maximum worker attempts exceeded.'
    });

    throw new Error('Maximum worker attempts exceeded.');
  }

  const now = new Date().toISOString();

  return updateJob(jobId, {
    status: 'Processing',
    progress: Math.max(job.progress, 1),
    workerAttempts: job.workerAttempts + 1,
    workerStartedAt: now,
    workerHeartbeatAt: now,
    error: null
  });
}

async function heartbeat(jobId, progress) {
  const updates = {
    workerHeartbeatAt: new Date().toISOString()
  };

  if (progress !== undefined) {
    const numericProgress = Number(progress);

    if (!Number.isFinite(numericProgress)) {
      throw new Error('Invalid worker progress.');
    }

    updates.progress = Math.max(
      0,
      Math.min(99, numericProgress)
    );
  }

  return updateJob(jobId, updates);
}

async function retryJob(jobId) {
  const job = await getJob(jobId);

  if (!job) {
    throw new Error('Job not found.');
  }

  if (job.status !== 'Failed') {
    throw new Error('Only failed jobs can be retried.');
  }

  if (job.workerAttempts >= MAX_WORKER_ATTEMPTS) {
    throw new Error('Maximum retry attempts reached.');
  }

  return updateJob(jobId, {
    status: 'Queued',
    progress: 0,
    provider: null,
    providerTaskId: null,
    storageKey: null,
    videoUrl: null,
    error: null,
    workerStartedAt: null,
    workerHeartbeatAt: null,
    completedAt: null,
    outputPayload: {}
  });
}

async function cancelJob(jobId, userId) {
  const job = await getJob(jobId);

  if (!job) {
    throw new Error('Job not found.');
  }

  if (userId && job.userId !== String(userId)) {
    throw new Error('You cannot cancel this job.');
  }

  if (
    job.status === 'Completed' ||
    job.status === 'Cancelled'
  ) {
    throw new Error('This job cannot be cancelled.');
  }

  if (
    job.status === 'Processing' &&
    job.providerTaskId
  ) {
    throw new Error(
      'This job has already been submitted to a provider. Provider cancellation must be handled separately.'
    );
  }

  return updateJob(jobId, {
    status: 'Cancelled',
    error: 'Job cancelled by user.'
  });
}

module.exports = {
  JOB_TYPES,
  JOB_STATUSES,
  MAX_WORKER_ATTEMPTS,
  createJob,
  getJob,
  updateJob,
  getQueuedJobs,
  incrementAttempt,
  heartbeat,
  retryJob,
  cancelJob,
  formatJob
};
