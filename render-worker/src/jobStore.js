
'use strict';

const { getStore } = require('@netlify/blobs');

const STORE_NAME = 'flow-ai-render-jobs';
const MAX_UPDATE_ATTEMPTS = 5;

function getJobsStore() {
  const siteID = String(
    process.env.NETLIFY_SITE_ID || ''
  ).trim();

  const token = String(
    process.env.NETLIFY_AUTH_TOKEN || ''
  ).trim();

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

async function createJob(taskId, payload) {
  validateTaskId(taskId);

  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload)
  ) {
    throw new Error('Render payload is required.');
  }

  const store = getJobsStore();
  const key = getTaskKey(taskId);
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

  try {
    await store.setJSON(key, job, {
      onlyIfNew: true
    });
  } catch (error) {
    const existing = await store.get(key, {
      type: 'json'
    }).catch(() => null);

    if (existing) {
      throw new Error('Render task already exists.');
    }

    throw error;
  }

  return job;
}

async function getJob(taskId) {
  const store = getJobsStore();
  const key = getTaskKey(taskId);

  const job = await store.get(key, {
    type: 'json'
  });

  return job || null;
}

async function updateJob(taskId, updates = {}) {
  validateTaskId(taskId);

  if (
    !updates ||
    typeof updates !== 'object' ||
    Array.isArray(updates)
  ) {
    throw new Error('Job updates must be an object.');
  }

  const store = getJobsStore();
  const key = getTaskKey(taskId);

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

  for (
    let attempt = 1;
    attempt <= MAX_UPDATE_ATTEMPTS;
    attempt += 1
  ) {
    const result = await store.getWithMetadata(key, {
      type: 'json'
    });

    if (!result || !result.data) {
      throw new Error('Render job not found.');
    }

    if (!result.etag) {
      throw new Error(
        'Unable to safely update render job: missing Blob ETag.'
      );
    }

    const existing = result.data;

    const nextJob = {
      ...existing,
      ...safeUpdates,
      taskId,
      updatedAt: new Date().toISOString()
    };

    if (nextJob.status === 'Completed') {
      nextJob.completedAt = new Date().toISOString();
      nextJob.progress = 100;
    }

    try {
      await store.setJSON(key, nextJob, {
        onlyIfMatch: result.etag
      });

      return nextJob;
    } catch (error) {
      if (attempt === MAX_UPDATE_ATTEMPTS) {
        throw new Error(
          'Render job changed repeatedly. Please retry the update.'
        );
      }
    }
  }

  throw new Error('Unable to update render job.');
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
      type: 'json'
    });

    if (
      !job ||
      !job.taskId ||
      !job.payload
    ) {
      continue;
    }

    if (
      job.status === 'Queued' ||
      job.status === 'Processing'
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
  getRecoverableJobs
};
