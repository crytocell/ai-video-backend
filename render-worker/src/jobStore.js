
'use strict';

const crypto = require('crypto');
const { getStore } = require('@netlify/blobs');

const STORE_NAME = 'flow-ai-render-jobs';

const LOCK_TTL_MS = 15 * 60 * 1000;
const MAX_UPDATE_ATTEMPTS = 5;
const MAX_LOCK_ATTEMPTS = 5;

const ALLOWED_JOB_STATUSES = [
  'Queued',
  'Processing',
  'Completed',
  'Failed',
  'Cancelled'
];

const ALLOWED_UPDATE_FIELDS = [
  'status',
  'progress',
  'storageKey',
  'videoUrl',
  'error',
  'output'
];

// ============================================
// STORAGE
// ============================================

function getJobsStore() {
  const siteID = String(
    process.env.NETLIFY_SITE_ID || ''
  ).trim();

  const token = String(
    process.env.NETLIFY_AUTH_TOKEN || ''
  ).trim();

  if (!siteID || !token) {
    throw new Error(
      'Netlify render job storage credentials are missing.'
    );
  }

  return getStore({
    name: STORE_NAME,
    siteID,
    token
  });
}

// ============================================
// VALIDATION
// ============================================

function validateTaskId(taskId) {
  if (
    typeof taskId !== 'string' ||
    !/^[a-f0-9-]{36}$/i.test(taskId)
  ) {
    throw new Error('Invalid render task ID.');
  }

  return taskId;
}

function getJobKey(taskId) {
  return `jobs/${validateTaskId(taskId)}.json`;
}

function getLockKey(taskId) {
  return `render-locks/${validateTaskId(taskId)}.json`;
}

function isValidLockToken(lockToken) {
  return Boolean(
    lockToken &&
    typeof lockToken === 'object' &&
    typeof lockToken.taskId === 'string' &&
    typeof lockToken.owner === 'string' &&
    typeof lockToken.key === 'string'
  );
}

function isConditionalWriteConflict(error) {
  const message = String(
    error && error.message || ''
  ).toLowerCase();

  const status = Number(
    error && (
      error.status ||
      error.statusCode
    )
  );

  return (
    status === 409 ||
    status === 412 ||
    message.includes('conflict') ||
    message.includes('precondition') ||
    message.includes('already exists') ||
    message.includes('etag') ||
    message.includes('condition')
  );
}

// ============================================
// CREATE JOB
// ============================================

async function createJob(taskId, payload) {
  validateTaskId(taskId);

  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload)
  ) {
    throw new Error('A valid render payload is required.');
  }

  const store = getJobsStore();
  const key = getJobKey(taskId);
  const now = new Date().toISOString();

  const job = {
    taskId,
    payload,
    status: 'Queued',
    progress: 0,
    storageKey: null,
    videoUrl: null,
    output: null,
    error: null,
    createdAt: now,
    updatedAt: now,
    completedAt: null
  };

  try {
    await store.setJSON(
      key,
      job,
      {
        onlyIfNew: true
      }
    );

    return job;
  } catch (error) {
    if (isConditionalWriteConflict(error)) {
      const existing = await store.getJSON(key);

      if (existing) {
        throw new Error(
          'A render job with this ID already exists.'
        );
      }
    }

    throw error;
  }
}

// ============================================
// GET JOB
// ============================================

async function getJob(taskId) {
  validateTaskId(taskId);

  const store = getJobsStore();

  return store.getJSON(
    getJobKey(taskId)
  );
}

// ============================================
// UPDATE JOB
// ============================================

async function updateJob(taskId, updates) {
  validateTaskId(taskId);

  if (
    !updates ||
    typeof updates !== 'object' ||
    Array.isArray(updates)
  ) {
    throw new Error('Invalid render job updates.');
  }

  const updateKeys = Object.keys(updates);

  for (const field of updateKeys) {
    if (!ALLOWED_UPDATE_FIELDS.includes(field)) {
      throw new Error(
        `Render job field cannot be updated: ${field}`
      );
    }
  }

  if (
    updates.status &&
    !ALLOWED_JOB_STATUSES.includes(updates.status)
  ) {
    throw new Error('Invalid render job status.');
  }

  if (updates.progress !== undefined) {
    const progress = Number(updates.progress);

    if (
      !Number.isFinite(progress) ||
      progress < 0 ||
      progress > 100
    ) {
      throw new Error('Invalid render progress value.');
    }
  }

  const store = getJobsStore();
  const key = getJobKey(taskId);

  for (
    let attempt = 0;
    attempt < MAX_UPDATE_ATTEMPTS;
    attempt += 1
  ) {
    const result = await store.getWithMetadata(
      key,
      {
        type: 'json'
      }
    );

    if (!result || !result.data) {
      throw new Error('Render job not found.');
    }

    if (!result.etag) {
      throw new Error(
        'Render job storage did not return an ETag.'
      );
    }

    const currentJob = result.data;

    const nextJob = {
      ...currentJob,
      ...updates,
      taskId,
      updatedAt: new Date().toISOString()
    };

    if (nextJob.status === 'Completed') {
      nextJob.progress = 100;
      nextJob.completedAt =
        nextJob.completedAt ||
        new Date().toISOString();
    }

    if (
      nextJob.status === 'Failed' ||
      nextJob.status === 'Cancelled'
    ) {
      nextJob.completedAt =
        nextJob.completedAt ||
        new Date().toISOString();
    }

    try {
      await store.setJSON(
        key,
        nextJob,
        {
          onlyIfMatch: result.etag
        }
      );

      return nextJob;
    } catch (error) {
      if (
        !isConditionalWriteConflict(error) ||
        attempt === MAX_UPDATE_ATTEMPTS - 1
      ) {
        throw error;
      }
    }
  }

  throw new Error(
    'Could not update render job after multiple attempts.'
  );
}

// ============================================
// RECOVERABLE JOBS
// ============================================

async function getRecoverableJobs() {
  const store = getJobsStore();

  const result = await store.list({
    prefix: 'jobs/'
  });

  const blobs = result && Array.isArray(result.blobs)
    ? result.blobs
    : [];

  const jobs = [];

  for (const blob of blobs) {
    const key = blob.key || blob.name;

    if (
      typeof key !== 'string' ||
      !key.startsWith('jobs/') ||
      !key.endsWith('.json')
    ) {
      continue;
    }

    try {
      const job = await store.getJSON(key);

      if (
        job &&
        (
          job.status === 'Queued' ||
          job.status === 'Processing'
        )
      ) {
        jobs.push(job);
      }
    } catch (error) {
      console.error(
        `[Job recovery] Could not read ${key}:`,
        error.message
      );
    }
  }

  return jobs;
}

// ============================================
// ACQUIRE DISTRIBUTED RENDER LOCK
// ============================================

async function acquireRenderLock(taskId) {
  validateTaskId(taskId);

  const store = getJobsStore();
  const key = getLockKey(taskId);

  const owner = crypto.randomUUID();

  for (
    let attempt = 0;
    attempt < MAX_LOCK_ATTEMPTS;
    attempt += 1
  ) {
    const now = Date.now();

    const lock = {
      taskId,
      owner,
      acquiredAt: now,
      expiresAt: now + LOCK_TTL_MS
    };

    // First attempt: create a new lock.
    if (attempt === 0) {
      try {
        await store.setJSON(
          key,
          lock,
          {
            onlyIfNew: true
          }
        );

        return {
          taskId,
          owner,
          key
        };
      } catch (error) {
        if (!isConditionalWriteConflict(error)) {
          throw error;
        }
      }
    }

    // Existing lock: inspect its current owner.
    const existing = await store.getWithMetadata(
      key,
      {
        type: 'json'
      }
    );

    if (!existing || !existing.data) {
      continue;
    }

    if (!existing.etag) {
      throw new Error(
        'Render lock storage did not return an ETag.'
      );
    }

    const currentLock = existing.data;

    // An unexpired lock belongs to another worker.
    if (
      Number(currentLock.expiresAt) > Date.now()
    ) {
      return null;
    }

    // Replace an expired lock using compare-and-swap.
    try {
      await store.setJSON(
        key,
        lock,
        {
          onlyIfMatch: existing.etag
        }
      );

      return {
        taskId,
        owner,
        key
      };
    } catch (error) {
      if (!isConditionalWriteConflict(error)) {
        throw error;
      }
    }
  }

  return null;
}

// ============================================
// RENEW DISTRIBUTED RENDER LOCK
// ============================================

async function renewRenderLock(lockToken) {
  if (!isValidLockToken(lockToken)) {
    return false;
  }

  const store = getJobsStore();

  const {
    taskId,
    owner,
    key
  } = lockToken;

  if (key !== getLockKey(taskId)) {
    return false;
  }

  try {
    const result = await store.getWithMetadata(
      key,
      {
        type: 'json'
      }
    );

    if (
      !result ||
      !result.data ||
      !result.etag
    ) {
      return false;
    }

    const currentLock = result.data;

    if (
      currentLock.owner !== owner ||
      currentLock.taskId !== taskId ||
      Number(currentLock.expiresAt) <= Date.now()
    ) {
      return false;
    }

    const renewedLock = {
      ...currentLock,
      expiresAt: Date.now() + LOCK_TTL_MS
    };

    await store.setJSON(
      key,
      renewedLock,
      {
        onlyIfMatch: result.etag
      }
    );

    return true;
  } catch (error) {
    if (isConditionalWriteConflict(error)) {
      return false;
    }

    throw error;
  }
}

// ============================================
// RELEASE DISTRIBUTED RENDER LOCK
// ============================================

async function releaseRenderLock(lockToken) {
  if (!isValidLockToken(lockToken)) {
    return false;
  }

  const store = getJobsStore();

  const {
    taskId,
    owner,
    key
  } = lockToken;

  if (key !== getLockKey(taskId)) {
    return false;
  }

  try {
    const result = await store.getWithMetadata(
      key,
      {
        type: 'json'
      }
    );

    if (
      !result ||
      !result.data ||
      !result.etag
    ) {
      return false;
    }

    const currentLock = result.data;

    // Never release another worker's lock.
    if (
      currentLock.owner !== owner ||
      currentLock.taskId !== taskId
    ) {
      return false;
    }

    const releasedLock = {
      ...currentLock,
      expiresAt: 0,
      releasedAt: Date.now()
    };

    await store.setJSON(
      key,
      releasedLock,
      {
        onlyIfMatch: result.etag
      }
    );

    return true;
  } catch (error) {
    if (isConditionalWriteConflict(error)) {
      return false;
    }

    throw error;
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  createJob,
  getJob,
  updateJob,
  getRecoverableJobs,
  acquireRenderLock,
  renewRenderLock,
  releaseRenderLock
};
