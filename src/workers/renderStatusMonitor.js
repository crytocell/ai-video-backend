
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
  return String(status || '').trim().toLowerCase();
}

function normalizeJobType(type) {
  return String(type || '').trim().toLowerCase();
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

function getRenderStorageKey(job) {
  return `${job.userId}/videos/render-${job.id}.mp4`;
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

  if (normalizeJobType(job.jobType) !== 'render') {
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
      message: 'Render job is no longer active.'
    };
  }

  if (!job.providerTaskId) {
    throw new Error(
      'Render job has no external provider task ID.'
    );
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
      'Unable to retrieve render status.'
    );
  }

  const status = normalizeStatus(statusResult.status);

  // ========================================
  // STILL PROCESSING
  // ========================================

  if (
    ['queued', 'pending', 'processing', 'running'].includes(status)
  ) {
    await jobQueue.updateJob(jobId, {
      status: 'Processing',
      progress: getProgress(statusResult.progress)
    });

    return {
      success: true,
      jobId,
      status: 'Processing',
      progress: getProgress(statusResult.progress)
    };
  }

  // ========================================
  // RENDER FAILED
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
  // VALIDATE COMPLETION STATUS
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
  // DETERMINISTIC STORAGE KEY
  // ========================================

  const storageKey = getRenderStorageKey(job);

  // If the previous invocation saved the video but failed
  // before updating Airtable, reuse that saved video.
  let saved;

  try {
    saved = await mediaService.saveMedia({
      userId: job.userId,
      projectId: job.projectId,
      category: 'videos',
      fileName: `render-${job.id}.mp4`,
      contentType: 'video/mp4',
      storageKey,
      buffer: Buffer.alloc(0)
    });
  } catch (error) {
    // An empty buffer is deliberately rejected by saveMedia.
    // Continue to download the real render output.
    if (
      !String(error.message || '').includes('empty')
    ) {
      throw error;
    }
  }

  // ========================================
  // DOWNLOAD AND SAVE IF NOT ALREADY STORED
  // ========================================

  if (!saved?.success) {
    const downloaded = await downloadRenderOutput(
      job.providerTaskId
    );

    const videoBuffer = getOutputBuffer(downloaded);

    if (!videoBuffer || videoBuffer.length === 0) {
      throw new Error(
        'Render worker returned an empty or invalid video.'
      );
    }

    const contentType =
      downloaded?.contentType || 'video/mp4';

    if (contentType !== 'video/mp4') {
      throw new Error(
        `Unexpected render content type: ${contentType}`
      );
    }

    saved = await mediaService.saveMedia({
      userId: job.userId,
      projectId: job.projectId,
      category: 'videos',
      fileName: `render-${job.id}.mp4`,
      contentType: 'video/mp4',
      storageKey,
      buffer: videoBuffer
    });
  }

  if (!saved?.success || !saved.key) {
    throw new Error('Unable to save the completed video.');
  }

  // ========================================
  // COMPLETE AIRTABLE JOB
  // ========================================

  const output = {
    success: true,
    providerTaskId: job.providerTaskId,
    storageKey: saved.key,
    contentType: 'video/mp4',
    fileSize: saved.size || null,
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
