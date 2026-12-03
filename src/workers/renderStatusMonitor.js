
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

const MAX_VIDEO_SIZE = 100 * 1024 * 1024;

// ============================================
// HELPERS
// ============================================

function normalizeStatus(status) {
  return String(status || '')
    .toLowerCase()
    .trim();
}

function isCompleted(status) {
  return [
    'completed',
    'complete',
    'succeeded',
    'success',
    'finished'
  ].includes(normalizeStatus(status));
}

function isFailed(status) {
  return [
    'failed',
    'error',
    'cancelled',
    'canceled'
  ].includes(normalizeStatus(status));
}

function isPending(status) {
  return [
    'queued',
    'pending',
    'processing',
    'running',
    'rendering',
    'in_progress'
  ].includes(normalizeStatus(status));
}

function isLockLost(checkLock) {
  return typeof checkLock === 'function' && checkLock();
}

function getTaskId(job) {
  return job.providerTaskId || null;
}

function getDownloadUrl(result) {
  return (
    result.videoUrl ||
    result.outputUrl ||
    result.downloadUrl ||
    result.output?.videoUrl ||
    result.output?.url ||
    null
  );
}

// ============================================
// FETCH PROVIDER STATUS
// ============================================

async function fetchProviderStatus(job) {
  const taskId = getTaskId(job);

  if (!taskId) {
    throw new Error('Render job has no provider task ID.');
  }

  return getRenderStatus(taskId);
}

// ============================================
// SAVE COMPLETED VIDEO
// ============================================

async function saveCompletedRender(job, statusResult) {
  const downloadUrl = getDownloadUrl(statusResult);

  if (!downloadUrl) {
    throw new Error(
      'Completed render has no downloadable video URL.'
    );
  }

  const downloaded = await downloadRenderOutput(
    downloadUrl,
    {
      maxBytes: MAX_VIDEO_SIZE
    }
  );

  if (
    !downloaded ||
    !Buffer.isBuffer(downloaded.buffer)
  ) {
    throw new Error('Render provider returned invalid video data.');
  }

  if (
    downloaded.buffer.length === 0 ||
    downloaded.buffer.length > MAX_VIDEO_SIZE
  ) {
    throw new Error('Rendered video has an invalid file size.');
  }

  const contentType =
    downloaded.contentType || 'video/mp4';

  if (!contentType.startsWith('video/')) {
    throw new Error('Downloaded file is not a video.');
  }

  // Save using the actual mediaService interface.
  const saved = await mediaService.saveMedia({
    userId: job.userId,
    projectId: job.projectId,
    category: 'videos',
    fileName: `render-${job.id}.mp4`,
    contentType,
    buffer: downloaded.buffer
  });

  if (!saved || !saved.success || !saved.key) {
    throw new Error('Unable to save completed video.');
  }

  // Use the actual key returned by storage.
  const updatedJob = await jobQueue.updateJob(job.id, {
    status: 'Completed',
    progress: 100,
    storageKey: saved.key,
    output: {
      storageKey: saved.key,
      contentType,
      fileSize: saved.size,
      providerTaskId: getTaskId(job)
    },
    error: null
  });

  if (!updatedJob) {
    throw new Error(
      'Video was saved, but the Airtable job could not be updated.'
    );
  }

  return {
    success: true,
    jobId: job.id,
    storageKey: saved.key,
    contentType,
    fileSize: saved.size
  };
}

// ============================================
// PROCESS ONE RENDER
// ============================================

async function monitorRenderLocked(jobId, checkLock) {
  const job = await jobQueue.getJob(jobId);

  if (!job) {
    return {
      success: false,
      jobId,
      message: 'Render job not found.'
    };
  }

  if (job.status !== 'Processing') {
    return {
      success: true,
      monitored: false,
      jobId,
      status: job.status
    };
  }

  if (!getTaskId(job)) {
    throw new Error('Render job has no provider task ID.');
  }

  if (isLockLost(checkLock)) {
    throw new Error('Render monitoring lock was lost.');
  }

  const result = await fetchProviderStatus(job);

  if (!result || result.success === false) {
    throw new Error(
      result?.error ||
      result?.message ||
      'Unable to retrieve render status.'
    );
  }

  const status = result.status || result.state || 'unknown';

  const progress = Math.min(
    99,
    Math.max(0, Number(result.progress) || 0)
  );

  if (isFailed(status)) {
    await jobQueue.updateJob(jobId, {
      status: 'Failed',
      progress,
      error:
        result.error ||
        result.message ||
        'External video rendering failed.'
    });

    return {
      success: false,
      monitored: true,
      jobId,
      status: 'Failed'
    };
  }

  if (isCompleted(status)) {
    if (isLockLost(checkLock)) {
      throw new Error(
        'Render monitoring lock was lost before download.'
      );
    }

    return saveCompletedRender(job, result);
  }

  if (isPending(status)) {
    await jobQueue.updateJob(jobId, {
      status: 'Processing',
      progress
    });

    return {
      success: true,
      monitored: true,
      pending: true,
      jobId,
      status,
      progress
    };
  }

  // Unknown provider statuses must not complete a job.
  return {
    success: true,
    monitored: true,
    pending: true,
    jobId,
    status: 'unknown'
  };
}

// ============================================
// LOCKED ENTRY POINT
// ============================================

async function monitorRender(jobId) {
  if (!jobId) {
    throw new Error('Render job ID is required.');
  }

  const lockResult = await withLock(
    `render-${jobId}`,
    async ({ isLockLost: checkLock }) => {
      return monitorRenderLocked(jobId, checkLock);
    }
  );

  if (!lockResult || !lockResult.acquired) {
    return {
      success: true,
      monitored: false,
      jobId,
      message: 'Another worker owns this render lock.'
    };
  }

  if (lockResult.lockLost) {
    throw new Error('Render monitoring lock was lost.');
  }

  return lockResult.result;
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  monitorRender,
  monitorRenderLocked,
  saveCompletedRender
};
