
'use strict';

const jobQueue = require('../services/jobQueue');
const mediaService = require('../services/mediaService');

const {
  getRenderStatus,
  downloadRenderOutput
} = require('../providers/video/renderWorker');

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

function getOutputBuffer(download) {
  if (Buffer.isBuffer(download)) {
    return download;
  }

  if (download && Buffer.isBuffer(download.buffer)) {
    return download.buffer;
  }

  if (download && Buffer.isBuffer(download.data)) {
    return download.data;
  }

  return null;
}

// ============================================
// COMPLETE JOB USING AN EXISTING STORAGE KEY
// ============================================

async function completeFromExistingStorage(job) {
  if (!job.storageKey) {
    return null;
  }

  const existing = await mediaService.retrieveMedia({
    userId: job.userId,
    key: job.storageKey
  });

  if (!existing?.buffer) {
    return null;
  }

  const output = {
    success: true,
    storageKey: job.storageKey,
    contentType:
      existing.metadata?.contentType || 'video/mp4',
    fileSize: existing.buffer.length,
    recovered: true
  };

  await jobQueue.updateJob(job.id, {
    status: 'Completed',
    progress: 100,
    storageKey: job.storageKey,
    output
  });

  return {
    success: true,
    jobId: job.id,
    status: 'Completed',
    storageKey: job.storageKey,
    recovered: true
  };
}

// ============================================
// MONITOR ONE RENDER JOB
// ============================================

async function monitorRenderJob(jobId) {
  if (!jobId) {
    throw new Error('A render job ID is required.');
  }

  const job = await jobQueue.getJob(jobId);

  if (!job) {
    throw new Error(`Render job ${jobId} was not found.`);
  }

  if (job.jobType !== 'render') {
    throw new Error('The supplied job is not a render job.');
  }

  if (job.status === 'Completed') {
    return {
      success: true,
      jobId,
      status: 'Completed',
      storageKey: job.storageKey || null,
      alreadyCompleted: true
    };
  }

  if (
    job.status === 'Failed' ||
    job.status === 'Cancelled'
  ) {
    return {
      success: false,
      jobId,
      status: job.status,
      message: 'This render job is no longer active.'
    };
  }

  if (!job.providerTaskId) {
    throw new Error(
      'Render job has no external provider task ID.'
    );
  }

  // ========================================
  // RECOVER PREVIOUSLY SAVED OUTPUT
  // ========================================

  if (job.storageKey) {
    try {
      const recovered = await completeFromExistingStorage(job);

      if (recovered) {
        return recovered;
      }
    } catch (error) {
      console.warn(
        `[RenderMonitor] Existing output could not be recovered for ${jobId}:`,
        error.message
      );
    }
  }

  // ========================================
  // CHECK EXTERNAL RENDER STATUS
  // ========================================

  const statusResult = await getRenderStatus(
    job.providerTaskId
  );

  if (!statusResult || statusResult.success === false) {
    throw new Error(
      statusResult?.error ||
      'Unable to retrieve external render status.'
    );
  }

  const status = normalizeStatus(statusResult.status);

  // ========================================
  // STILL PROCESSING
  // ========================================

  if (
    ['queued', 'pending', 'processing', 'running'].includes(status)
  ) {
    const progress = getProgress(statusResult.progress);

    await jobQueue.updateJob(jobId, {
      status: 'Processing',
      progress
    });

    return {
      success: true,
      jobId,
      status: 'Processing',
      progress
    };
  }

  // ========================================
  // EXTERNAL RENDER FAILED
  // ========================================

  if (
    ['failed', 'error', 'cancelled', 'canceled'].includes(status)
  ) {
    const message =
      statusResult.error ||
      `External render ended with status: ${status}`;

    await jobQueue.updateJob(jobId, {
      status: 'Failed',
      error: message
    });

    return {
      success: false,
      jobId,
      status: 'Failed',
      error: message
    };
  }

  // ========================================
  // UNKNOWN STATUS
  // ========================================

  if (
    !['completed', 'complete', 'succeeded', 'success'].includes(status)
  ) {
    return {
      success: false,
      jobId,
      status: 'Unknown',
      message: `Unrecognized render status: ${status}`
    };
  }

  // ========================================
  // DOWNLOAD COMPLETED MP4
  // ========================================

  const downloaded = await downloadRenderOutput(
    job.providerTaskId
  );

  const videoBuffer = getOutputBuffer(downloaded);

  if (!videoBuffer || videoBuffer.length === 0) {
    throw new Error(
      'The render worker returned an empty or invalid video.'
    );
  }

  const contentType =
    downloaded?.contentType || 'video/mp4';

  if (contentType !== 'video/mp4') {
    throw new Error(
      `Unexpected render content type: ${contentType}`
    );
  }

  // ========================================
  // SAVE VIDEO
  // ========================================

  const saved = await mediaService.saveMedia({
    userId: job.userId,
    projectId: job.projectId,
    category: 'videos',
    fileName: `render-${job.id}.mp4`,
    contentType: 'video/mp4',
    buffer: videoBuffer
  });

  if (!saved?.success || !saved.key) {
    throw new Error(
      'The completed video could not be saved.'
    );
  }

  // ========================================
  // UPDATE AIRTABLE JOB
  // ========================================

  const output = {
    success: true,
    providerTaskId: job.providerTaskId,
    storageKey: saved.key,
    contentType: 'video/mp4',
    fileSize: saved.size || videoBuffer.length,
    completedAt: new Date().toISOString()
  };

  await jobQueue.updateJob(jobId, {
    status: 'Completed',
    progress: 100,
    storageKey: saved.key,
    output
  });

  return {
    success: true,
    jobId,
    status: 'Completed',
    storageKey: saved.key,
    fileSize: output.fileSize
  };
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  monitorRenderJob
};
