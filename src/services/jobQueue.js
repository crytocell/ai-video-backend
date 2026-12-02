
const { getTable } = require('../config/database');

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

function escapeFormula(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function requiredString(value, field, maxLength = 200) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field} is required.`);
  }

  const result = value.trim();

  if (result.length > maxLength) {
    throw new Error(`${field} is too long.`);
  }

  return result;
}

function parsePayload(value) {
  if (!value) return {};

  try {
    return JSON.parse(value);
  } catch {
    return {};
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
    jobType: fields.JobType || 'video',
    provider: fields.Provider || null,
    providerTaskId: fields.ProviderTaskId || null,
    model: fields.Model || null,
    status: fields.Status || 'Queued',
    progress: Number(fields.Progress || 0),
    attempts: Number(fields.WorkerAttempts || 0),
    payload: parsePayload(fields.InputPayload),
    output: parsePayload(fields.OutputPayload),
    error: fields.Error || null,
    storageKey: fields.StorageKey || null,
    createdAt: fields.CreatedAt || null,
    completedAt: fields.CompletedAt || null
  };
}

function getJobsTable() {
  return getTable('GENERATION_JOBS');
}

async function createJob(input) {
  if (!input || typeof input !== 'object') {
    throw new Error('Job details are required.');
  }

  const userId = requiredString(input.userId, 'User ID');
  const projectId = requiredString(input.projectId, 'Project ID');
  const jobType = input.jobType || 'video';

  if (!ALLOWED_JOB_TYPES.includes(jobType)) {
    throw new Error('Unsupported job type.');
  }

  const idempotencyKey = input.idempotencyKey
    ? requiredString(input.idempotencyKey, 'Idempotency key', 150)
    : null;

  const table = getJobsTable();

  if (idempotencyKey) {
    const formula =
      `AND({UserId}='${escapeFormula(userId)}',` +
      `{IdempotencyKey}='${escapeFormula(idempotencyKey)}')`;

    const existing = await table.select({
      filterByFormula: formula,
      maxRecords: 1
    }).firstPage();

    if (existing.length) {
      return {
        job: formatJob(existing[0]),
        existing: true
      };
    }
  }

  const now = new Date().toISOString();

  const fields = {
    UserId: userId,
    ProjectId: projectId,
    JobType: jobType,
    Provider: input.provider || 'Pending',
    Model: input.model || 'Pending',
    Status: 'Queued',
    Progress: 0,
    WorkerAttempts: 0,
    InputPayload: JSON.stringify(input.payload || {}),
    CreatedAt: now
  };

  if (input.sceneId) fields.SceneId = String(input.sceneId);
  if (input.prompt) fields.Prompt = String(input.prompt).slice(0, 30000);
  if (input.duration != null) fields.Duration = Number(input.duration);
  if (input.aspectRatio) fields.AspectRatio = input.aspectRatio;
  if (idempotencyKey) fields.IdempotencyKey = idempotencyKey;

  const record = await table.create(fields);

  return {
    job: formatJob(record),
    existing: false
  };
}

async function getJob(jobId) {
  const id = requiredString(jobId, 'Job ID');

  try {
    const record = await getJobsTable().find(id);
    return formatJob(record);
  } catch (error) {
    if (error.statusCode) throw error;

    const notFound = new Error('Generation job was not found.');
    notFound.statusCode = 404;
    throw notFound;
  }
}

async function updateJob(jobId, updates = {}) {
  const id = requiredString(jobId, 'Job ID');
  const fields = {};

  if (updates.status) {
    if (!ALLOWED_STATUSES.includes(updates.status)) {
      throw new Error('Invalid job status.');
    }

    fields.Status = updates.status;
  }

  if (updates.progress != null) {
    const progress = Number(updates.progress);

    if (!Number.isFinite(progress) || progress < 0 || progress > 100) {
      throw new Error('Job progress must be between 0 and 100.');
    }

    fields.Progress = progress;
  }

  if (updates.providerTaskId != null) {
    fields.ProviderTaskId = String(updates.providerTaskId);
  }

  if (updates.provider != null) {
    fields.Provider = String(updates.provider);
  }

  if (updates.model != null) {
    fields.Model = String(updates.model);
  }

  if (updates.error != null) {
    fields.Error = String(updates.error).slice(0, 5000);
  }

  if (updates.storageKey != null) {
    fields.StorageKey = String(updates.storageKey);
  }

  if (updates.output != null) {
    fields.OutputPayload = JSON.stringify(updates.output);
  }

  if (updates.workerStartedAt) {
    fields.WorkerStartedAt = updates.workerStartedAt;
  }

  if (updates.workerAttempts != null) {
    const attempts = Number(updates.workerAttempts);

    if (!Number.isInteger(attempts) || attempts < 0) {
      throw new Error('Invalid worker attempt count.');
    }

    fields.WorkerAttempts = attempts;
  }

  if (updates.status === 'Completed' || updates.status === 'Failed') {
    fields.CompletedAt = new Date().toISOString();
  }

  if (!Object.keys(fields).length) {
    throw new Error('No valid job updates were provided.');
  }

  const record = await getJobsTable().update(id, fields);

  return formatJob(record);
}

async function getQueuedJobs(limit = 20) {
  const safeLimit = Math.min(
    100,
    Math.max(1, Number(limit) || 20)
  );

  const records = await getJobsTable().select({
    filterByFormula: "{Status}='Queued'",
    sort: [{ field: 'CreatedAt', direction: 'asc' }],
    maxRecords: safeLimit
  }).firstPage();

  return records.map(formatJob);
}

async function incrementAttempt(jobId) {
  const job = await getJob(jobId);

  if (job.attempts >= MAX_ATTEMPTS) {
    const error = new Error('This job has reached its maximum retry count.');
    error.statusCode = 409;
    throw error;
  }

  return updateJob(jobId, {
    workerAttempts: job.attempts + 1,
    workerStartedAt: new Date().toISOString(),
    status: 'Processing'
  });
}

async function retryJob(jobId) {
  const job = await getJob(jobId);

  if (!job) {
    const error = new Error('Generation job was not found.');
    error.statusCode = 404;
    throw error;
  }

  if (job.status !== 'Failed') {
    const error = new Error('Only failed jobs can be retried.');
    error.statusCode = 409;
    throw error;
  }

  if (job.attempts >= MAX_ATTEMPTS) {
    const error = new Error('This job has reached its maximum retry count.');
    error.statusCode = 409;
    throw error;
  }

  return updateJob(jobId, {
    status: 'Queued',
    progress: 0,
    error: ''
  });
}

async function cancelJob(jobId, userId) {
  const job = await getJob(jobId);

  if (!job || job.userId !== String(userId)) {
    const error = new Error('Generation job was not found.');
    error.statusCode = 404;
    throw error;
  }

  if (!['Queued', 'Processing'].includes(job.status)) {
    const error = new Error('This job can no longer be cancelled.');
    error.statusCode = 409;
    throw error;
  }

  return updateJob(jobId, {
    status: 'Cancelled'
  });
}

module.exports = {
  MAX_ATTEMPTS,
  createJob,
  getJob,
  updateJob,
  getQueuedJobs,
  incrementAttempt,
  retryJob,
  cancelJob
};
