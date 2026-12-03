
'use strict';

const crypto = require('crypto');
const { getStore } = require('@netlify/blobs');

const STORE_NAME = 'flow-ai-render-jobs';
const LOCK_DURATION_MS = 15 * 60 * 1000;

function getJobsStore() {
  const siteID = String(process.env.NETLIFY_SITE_ID || '').trim();
  const token = String(process.env.NETLIFY_AUTH_TOKEN || '').trim();

  if (!siteID || !token) {
    throw new Error(
      'NETLIFY_SITE_ID and NETLIFY_AUTH_TOKEN must be configured.'
    );
  }

  return getStore({
    name: STORE_NAME,
    siteID,
    token
  });
}

function validateTaskId(taskId) {
  if (
    typeof taskId !== 'string' ||
    !/^[a-f0-9-]{36}$/i.test(taskId)
  ) {
    throw new Error('Invalid render task ID.');
  }
}

function getTaskKey(taskId) {
  validateTaskId(taskId);
  return `renders/${taskId}.json`;
}

function getLockKey(taskId) {
  validateTaskId(taskId);
  return `render-locks/${taskId}.json`;
}

async function createJob(taskId, payload) {
  validateTaskId(taskId);

  if (!payload || typeof payload !== 'object') {
    throw new Error('Render payload is required.');
  }

  const store = getJobsStore();
  const now = new Date().toISOString();

  const job = {
    taskId,
    status: 'Queued',
    progress: 0,
    payload,
    storageKey: null,
    videoUrl: null,
    error: null,
    output: null,
    createdAt: now,
    updatedAt: now,
    completedAt: null
  };

  const result = await store.setJSON(
    getTaskKey(taskId),
    job,
    { onlyIfNew: true }
  );

  if (!result.modified || !result.etag) {
    throw new Error('Could not create unique render task.');
  }

  return job;
}

async function getJob(taskId) {
  const store = getJobsStore();

  return await store.get(getTaskKey(taskId), {
    type: 'json',
    consistency: 'strong'
  }) || null;
}

async function updateJob(taskId, updates = {}) {
  validateTaskId(taskId);

  if (!updates || typeof updates !== 'object') {
    throw new Error('Job updates must be an object.');
  }

  const store = getJobsStore();
  const key = getTaskKey(taskId);

  const existing = await store.getWithMetadata(key, {
    type: 'json',
    consistency: 'strong'
  });

  if (!existing || !existing.data) {
    throw new Error('Render job not found.');
  }

  const allowedFields = [
    'status',
    'progress',
    'storageKey',
    'videoUrl',
    'error',
    'output'
  ];

  const safeUpdates = {};

  for (const field of allowedFields) {
    if (updates[field] !== undefined) {
      safeUpdates[field] = updates[field];
    }
  }

  const nextJob = {
    ...existing.data,
    ...safeUpdates,
    taskId,
    updatedAt: new Date().toISOString()
  };

  if (nextJob.status === 'Completed') {
    nextJob.completedAt = new Date().toISOString();
    nextJob.progress = 100;
  }

  const result = await store.setJSON(key, nextJob, {
    onlyIfMatch: existing.etag
  });

  if (!result.modified || !result.etag) {
    throw new Error(
      'Render job changed concurrently. Update was not applied.'
    );
  }

  return nextJob;
}

// Atomically claim a render task.
async function acquireRenderLock(taskId) {
  validateTaskId(taskId);

  const store = getJobsStore();
  const key = getLockKey(taskId);
  const owner = crypto.randomUUID();

  const lock = {
    taskId,
    owner,
    expiresAt: Date.now() + LOCK_DURATION_MS,
    updatedAt: new Date().toISOString()
  };

  const current = await store.getWithMetadata(key, {
    type: 'json',
    consistency: 'strong'
  });

  if (!current) {
    const created = await store.setJSON(key, lock, {
      onlyIfNew: true
    });

    if (!created.modified || !created.etag) {
      return null;
    }

    return { taskId, owner };
  }

  const currentLock = current.data;

  if (
    currentLock &&
    Number(currentLock.expiresAt) > Date.now()
  ) {
    return null;
  }

  // The old lease expired. Replace it only if its ETag
  // still matches the version we just inspected.
  const replaced = await store.setJSON(key, lock, {
    onlyIfMatch: current.etag
  });

  if (!replaced.modified || !replaced.etag) {
    return null;
  }

  return { taskId, owner };
}

// Renew a lock while its render is running.
async function renewRenderLock(lockToken) {
  if (!lockToken || !lockToken.taskId || !lockToken.owner) {
    return false;
  }

  const store = getJobsStore();
  const key = getLockKey(lockToken.taskId);

  const current = await store.getWithMetadata(key, {
    type: 'json',
    consistency: 'strong'
  });

  if (
    !current ||
    !current.data ||
    current.data.owner !== lockToken.owner
  ) {
    return false;
  }

  const nextLock = {
    ...current.data,
    expiresAt: Date.now() + LOCK_DURATION_MS,
    updatedAt: new Date().toISOString()
  };

  const result = await store.setJSON(key, nextLock, {
    onlyIfMatch: current.etag
  });

  return Boolean(result.modified && result.etag);
}

// Release only the lock owned by this worker.
// Keep the record so another worker can replace it safely.
async function releaseRenderLock(lockToken) {
  if (!lockToken || !lockToken.taskId || !lockToken.owner) {
    return false;
  }

  const store = getJobsStore();
  const key = getLockKey(lockToken.taskId);

  const current = await store.getWithMetadata(key, {
    type: 'json',
    consistency: 'strong'
  });

  if (
    !current ||
    !current.data ||
    current.data.owner !== lockToken.owner
  ) {
    return false;
  }

  const releasedLock = {
    ...current.data,
    expiresAt: 0,
    releasedAt: new Date().toISOString()
  };

  const result = await store.setJSON(key, releasedLock, {
    onlyIfMatch: current.etag
  });

  return Boolean(result.modified && result.etag);
}

async function getRecoverableJobs() {
  const store = getJobsStore();

  const result = await store.list({
    prefix: 'renders/'
  });

  const blobs = Array.isArray(result.blobs)
    ? result.blobs
    : [];

  const recoverableJobs = [];

  for (const blob of blobs) {
    if (
      !blob ||
      typeof blob.key !== 'string' ||
      !/^renders\/[a-f0-9-]{36}\.json$/i.test(blob.key)
    ) {
      continue;
    }

    const job = await store.get(blob.key, {
      type: 'json',
      consistency: 'strong'
    });

    if (
      job &&
      job.taskId &&
      job.payload &&
      (
        job.status === 'Queued' ||
        job.status === 'Processing'
      )
    ) {
      recoverableJobs.push(job);
    }
  }

  return recoverableJobs;
}

module.exports = {
  createJob,
  getJob,
  updateJob,
  getRecoverableJobs,
  acquireRenderLock,
  renewRenderLock,
  releaseRenderLock
};
