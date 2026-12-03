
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
const POLL_TIMEOUT = 15000;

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

function getTaskId(job) {
  return (
    job.providerTaskId ||
    job.ProviderTaskId ||
    null
  );
}

function getFileExtension(contentType) {
  const type = String(contentType || '').toLowerCase();

  if (type.includes('webm')) return 'webm';
  if (type.includes('quicktime')) return 'mov';

  return 'mp4';
}

// ============================================
// PROVIDER STATUS
// ============================================

async function fetchProviderStatus(job) {
  const taskId = getTaskId(job);

  if (!taskId) {
    throw new Error(
      'Render job has no provider task ID.'
    );
  }

  return getRenderStatus(taskId, {
    provider: job.provider
  });
}

// ============================================
// SAVE COMPLETED OUTPUT
// ============================================

async function saveCompletedRender(job, statusResult) {
  const taskId = getTaskId(job);

  const downloadUrl =
    statusResult.videoUrl ||
    statusResult.outputUrl ||
    statusResult.downloadUrl ||
    statusResult.result?.videoUrl ||
    statusResult.result?.url;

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

  if (!downloaded?.buffer || !Buffer.isBuffer(downloaded.buffer)) {
    throw new Error(
      'Render provider returned invalid video data.'
    );
  }

  if (downloaded.buffer.length > MAX_VIDEO_SIZE) {
    throw new Error(
      'Rendered video exceeds the maximum file size.'
    );
  }

  const contentType =
    downloaded.contentType || 'video/mp4';

  const extension = getFileExtension(contentType);

  const saved = await mediaService.saveMedia({
    userId: job.userId,
    projectId: job.projectId,
    category: 'videos',
    fileName: `render-${job.id}.${extension}`,
    contentType,
    buffer: downloaded.buffer
  });

  if (!saved?.success || !saved.key) {
    throw new Error(
      'Unable to save completed video.'
    );
  }

  // Save the asset before completing the job.
  await jobQueue.updateJob(job.id, {
    status: 'Completed',
    progress: 100,
    storageKey: saved.key,
    videoUrl: null,
    output: {
      taskId,
      storageKey: saved.key,
      contentType,
      fileSize: saved.size || downloaded.buffer.length
    },
    error: null
  });

  return {
    success: true,
    jobId: job.id,
    storageKey: saved.key,
    contentType,
    fileSize: saved.size || downloaded.buffer.length
  };
}

// ============================================
// PROCESS ONE RENDER
// ============================================

async function monitorRenderLocked(jobId, isLockLost) {
  let job = await jobQueue.getJob(jobId);

  if (!job) {
    return {
      success: false,
      message: 'Render job not found.'
    };
  }

  if (job.status !== 'Processing') {
    return {
      success: true,
      monitored: false,
      message: `Job is ${job.status}.`
    };
  }

  if (!getTaskId(job)) {
    return {
      success: false,
      monitored: false,
      message: 'Render job has no provider task ID.'
    };
  }

  if (isLockLost()) {
    throw new Error(
      'Render monitoring lock was lost.'
    );
  }

  const result = await fetchProviderStatus(job);

  if (!result || result.success === false) {
    throw new Error(
      result?.error ||
      result?.message ||
      'Unable to retrieve render status.'
    );
  }

  const status =
    result.status ||
    result.state ||
    'unknown';

  const progress = Math.min(
    99,
    Math.max(
      0,
      Number(result.progress) || 0
    )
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
      status: 'Failed',
      jobId
    };
  }

  if (isCompleted(status)) {
    if (isLockLost()) {
      throw new Error(
        'Render monitoring lock was lost before output saving.'
      );
    }

    return await saveCompletedRender(job, result);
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

  return {
    success: true,
    monitored: true,
    pending: true,
    jobId,
    status: 'unknown'
  };
}

// ============================================
// LOCKED MONITOR ENTRY POINT
// ============================================

async function monitorRender(jobId) {
  if (!jobId) {
    throw new Error(
      'Render job ID is required.'
    );
  }

  const lockResult = await withLock(
    `render-${jobId}`,
    async ({ isLockLost }) => {
      return monitorRenderLocked(
        jobId,
        isLockLost
      );
    }
  );

  if (!lockResult?.acquired) {
    return {
      success: true,
      monitored: false,
      jobId,
      message: 'Another worker owns this render lock.'
    };
  }

  if (lockResult.lockLost) {
    throw new Error(
      'Render monitoring lock was lost.'
    );
  }

  return lockResult.result;
}

// ============================================
// MONITOR MULTIPLE RENDERS
// ============================================

async function monitorActiveRenders(limit = 5) {
  const jobs = await jobQueue.getProcessingRenderJobs(limit);

  const results = [];

  for (const job of jobs) {
    try {
      const result = await monitorRender(job.id);

      results.push(result);
    } catch (error) {
      console.error(
        `[RenderMonitor] ${job.id}:`,
        error.message
      );

      results.push({
        success: false,
        jobId: job.id,
        error: error.message
      });
    }
  }

  return {
    success: true,
    checked: results.length,
    results
  };
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  monitorRender,
  monitorActiveRenders,
  monitorRenderLocked,
  saveCompletedRender
};
