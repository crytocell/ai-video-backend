
'use strict';

const jobQueue = require('../services/jobQueue');
const mediaService = require('../services/mediaService');

const {
  getRenderStatus,
  downloadRenderOutput
} = require('../providers/video/renderWorker');

const {
  withLock
} = require('../services/workerLock');

// ============================================
// CONFIGURATION
// ============================================

const ACTIVE_STATUSES = [
  'queued',
  'pending',
  'processing',
  'running'
];

const COMPLETED_STATUSES = [
  'completed',
  'complete',
  'succeeded',
  'success'
];

const FAILED_STATUSES = [
  'failed',
  'error',
  'cancelled',
  'canceled'
];

// ============================================
// HELPERS
// ============================================

function normalizeStatus(status) {
  return String(status || '')
    .trim()
    .toLowerCase();
}

function getProgress(value) {
  const progress = Number(value);

  if (!Number.isFinite(progress)) {
    return 5;
  }

  return Math.max(5, Math.min(99, progress));
}

function getRenderStorageKey(job) {
  return `${job.userId}/videos/render-${job.id}.mp4`;
}

function getOutputBuffer(result) {
  if (Buffer.isBuffer(result)) {
    return result;
  }

  if (Buffer.isBuffer(result?.buffer)) {
    return result.buffer;
  }

  if (Buffer.isBuffer(result?.data)) {
    return result.data;
  }

  return null;
}

function isMissingMedia(error) {
  return Number(error?.statusCode) === 404;
}

// ============================================
// COMPLETE RENDER JOB
// ============================================

async function completeRenderJob(job, storageKey, fileSize) {
  const output = {
    success: true,
    providerTaskId: job.providerTaskId,
    storageKey,
    contentType: 'video/mp4',
    fileSize,
    completedAt: new Date().toISOString()
  };

  await jobQueue.updateJob(job.id, {
    status: 'Completed',
    progress: 100,
    storageKey,
    output,
    error: ''
  });

  return {
    success: true,
    jobId: job.id,
    status: 'Completed',
    storageKey,
    fileSize
  };
}

// ============================================
// RECOVER EXISTING VIDEO
// ============================================

async function recoverExistingOutput(job, storageKey) {
  try {
    const existing = await mediaService.retrieveMedia({
      userId: job.userId,
      key: storageKey
    });

    if (
      !existing ||
      !Buffer.isBuffer(existing.buffer) ||
      existing.buffer.length === 0
    ) {
      return null;
    }

    return await completeRenderJob(
      job,
      storageKey,
      existing.buffer.length
    );

  } catch (error) {
    if (isMissingMedia(error)) {
      return null;
    }

    throw error;
  }
}

// ============================================
// HANDLE PROVIDER FAILURE
// ============================================

async function handleProviderFailure(job, statusResult, status) {
  const message =
    statusResult.error ||
    `External render failed with status: ${status}`;

  await jobQueue.updateJob(job.id, {
    status: 'Failed',
    error: message
  });

  return {
    success: false,
    jobId: job.id,
    status: 'Failed',
    error: message
  };
}

// ============================================
// MONITOR RENDER JOB
// ============================================

async function monitorRenderJobLocked(jobId) {
  // Always read the latest job state.
  const job = await jobQueue.getJob(jobId);

  if (!job) {
    throw new Error(
      `Render job ${jobId} was not found.`
    );
  }

  if (
    String(job.jobType || '').toLowerCase() !== 'render'
  ) {
    throw new Error(
      'The supplied job is not a render job.'
    );
  }

  // Already completed.
  if (job.status === 'Completed') {
    return {
      success: true,
      jobId,
      status: 'Completed',
      storageKey: job.storageKey || null,
      alreadyCompleted: true
    };
  }

  // Terminal jobs must not be processed again.
  if (
    job.status === 'Failed' ||
    job.status === 'Cancelled'
  ) {
    return {
      success: false,
      jobId,
      status: job.status,
      message: 'Render job is no longer active.'
    };
  }

  if (!job.providerTaskId) {
    throw new Error(
      'Render job is missing its provider task ID.'
    );
  }

  // ========================================
  // DETERMINISTIC STORAGE KEY
  // ========================================

  const storageKey = getRenderStorageKey(job);

  // ========================================
  // RECOVER PREVIOUSLY SAVED VIDEO
  // ========================================

  const recovered = await recoverExistingOutput(
    job,
    storageKey
  );

  if (recovered) {
    return recovered;
  }

  // ========================================
  // CHECK EXTERNAL PROVIDER
  // ========================================

  const statusResult = await getRenderStatus(
    job.providerTaskId
  );

  if (
    !statusResult ||
    statusResult.success === false
  ) {
    throw new Error(
      statusResult?.error ||
      'Unable to retrieve external render status.'
    );
  }

  const status = normalizeStatus(
    statusResult.status
  );

  // ========================================
  // RENDER STILL RUNNING
  // ========================================

  if (ACTIVE_STATUSES.includes(status)) {
    const progress = getProgress(
      statusResult.progress
    );

    await jobQueue.updateJob(jobId, {
      status: 'Processing',
      progress,
      workerHeartbeatAt: new Date().toISOString()
    });

    return {
      success: true,
      jobId,
      status: 'Processing',
      progress
    };
  }

  // ========================================
  // RENDER FAILED
  // ========================================

  if (FAILED_STATUSES.includes(status)) {
    return handleProviderFailure(
      job,
      statusResult,
      status
    );
  }

  // ========================================
  // UNKNOWN STATUS
  // ========================================

  if (!COMPLETED_STATUSES.includes(status)) {
    return {
      success: false,
      jobId,
      status: 'Unknown',
      message: `Unrecognized provider status: ${status}`
    };
  }

  // ========================================
  // DOWNLOAD COMPLETED VIDEO
  // ========================================

  const downloaded = await downloadRenderOutput(
    job.providerTaskId
  );

  const videoBuffer = getOutputBuffer(downloaded);

  if (
    !videoBuffer ||
    videoBuffer.length === 0
  ) {
    throw new Error(
      'The render provider returned an empty video.'
    );
  }

  const contentType =
    downloaded?.contentType || 'video/mp4';

  if (contentType !== 'video/mp4') {
    throw new Error(
      `Expected video/mp4 but received ${contentType}.`
    );
  }

  // ========================================
  // SAVE VIDEO WITH DETERMINISTIC KEY
  // ========================================

  const saved = await mediaService.saveMedia({
    userId: job.userId,
    projectId: job.projectId,
    category: 'videos',
    fileName: `render-${job.id}.mp4`,
    contentType: 'video/mp4',
    storageKey,
    buffer: videoBuffer
  });

  if (
    !saved ||
    !saved.success ||
    !saved.key
  ) {
    throw new Error(
      'Unable to save the completed MP4 video.'
    );
  }

  // ========================================
  // COMPLETE AIRTABLE JOB
  // ========================================

  return completeRenderJob(
    job,
    saved.key,
    saved.size || videoBuffer.length
  );
}

// ============================================
// PUBLIC MONITOR FUNCTION
// ============================================

async function monitorRenderJob(jobId) {
  if (!jobId) {
    throw new Error(
      'A render job ID is required.'
    );
  }

  const lockResult = await withLock(
    `render-${jobId}`,
    async ({ isLockLost }) => {
      const result = await monitorRenderJobLocked(jobId);

      if (isLockLost()) {
        console.error(
          `[RenderMonitor] Lock ownership lost for ${jobId}.`
        );
      }

      return result;
    }
  );

  if (!lockResult.acquired) {
    return {
      success: true,
      skipped: true,
      jobId,
      message: 'Another worker is monitoring this render.'
    };
  }

  return lockResult.result;
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  monitorRenderJob
};
