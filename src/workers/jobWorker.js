
'use strict';

const jobQueue = require('../services/jobQueue');
const mediaService = require('../services/mediaService');
const assetService = require('../services/assetService');

const {
  getRenderStatus,
  downloadRenderOutput
} = require('../providers/video/renderWorker');

const {
  withLock
} = require('../services/workerLock');

const MAX_OUTPUT_SIZE = 100 * 1024 * 1024;

function isLockUnavailable(result) {
  return Boolean(
    result &&
    result.acquired === false &&
    result.skipped === true
  );
}

function normalizeStatus(status) {
  return String(status || '')
    .trim()
    .toLowerCase();
}

function validateJob(job) {
  if (!job || typeof job !== 'object') {
    throw new Error('A render job is required.');
  }

  if (!job.id) {
    throw new Error('Render job ID is missing.');
  }

  if (!job.userId) {
    throw new Error('Render job user ID is missing.');
  }

  if (!job.providerTaskId) {
    throw new Error('Render worker task ID is missing.');
  }
}

function validateDownload(download) {
  if (
    !download ||
    download.success !== true ||
    !Buffer.isBuffer(download.buffer) ||
    download.buffer.length === 0
  ) {
    throw new Error(
      'Render worker did not return a valid video file.'
    );
  }

  if (download.buffer.length > MAX_OUTPUT_SIZE) {
    throw new Error('Rendered video exceeds the 100 MB limit.');
  }

  const contentType = String(
    download.contentType || 'video/mp4'
  ).toLowerCase();

  if (
    contentType !== 'video/mp4' &&
    contentType !== 'application/octet-stream'
  ) {
    throw new Error('Rendered output is not an MP4 video.');
  }

  if (
    download.buffer.length < 12 ||
    download.buffer.toString('ascii', 4, 8) !== 'ftyp'
  ) {
    throw new Error('Rendered output is not a valid MP4 file.');
  }

  return true;
}

function makeFileName(job) {
  const safeId = String(job.id)
    .replace(/[^a-zA-Z0-9_-]/g, '');

  return `flow-render-${safeId || Date.now()}.mp4`;
}

async function saveCompletedRender(job, isLockLost = () => false) {
  validateJob(job);

  if (isLockLost()) {
    throw new Error('Render monitoring lock was lost.');
  }

  const fileName = makeFileName(job);

  // Check Airtable first to avoid creating duplicate export assets.
  const existingAsset = await assetService.findGeneratedAsset({
    jobId: job.id,
    type: 'export',
    name: fileName,
    userId: job.userId
  });

  if (existingAsset && existingAsset.storageKey) {
    if (isLockLost()) {
      throw new Error('Render monitoring lock was lost.');
    }

    const completedJob = await jobQueue.updateJob(job.id, {
      status: 'Completed',
      progress: 100,
      storageKey: existingAsset.storageKey,
      videoUrl: existingAsset.fileUrl || null,
      error: null,
      completedAt: new Date().toISOString(),
      outputPayload: {
        taskId: job.providerTaskId,
        storageKey: existingAsset.storageKey,
        fileUrl: existingAsset.fileUrl || null,
        contentType: existingAsset.contentType || 'video/mp4',
        fileSize: existingAsset.fileSize || null,
        assetId: existingAsset.id,
        recovered: true
      }
    });

    return {
      success: true,
      recovered: true,
      job: completedJob,
      asset: existingAsset
    };
  }

  // Download the completed output from the render worker.
  const download = await downloadRenderOutput(
    job.providerTaskId
  );

  validateDownload(download);

  if (isLockLost()) {
    throw new Error('Render monitoring lock was lost.');
  }

  // Store the finished video in the main Flow media store.
  const savedMedia = await mediaService.saveMedia({
    userId: job.userId,
    category: 'exports',
    fileName,
    contentType: 'video/mp4',
    buffer: download.buffer
  });

  if (!savedMedia || !savedMedia.success || !savedMedia.key) {
    throw new Error('Could not save the rendered video.');
  }

  if (isLockLost()) {
    throw new Error('Render monitoring lock was lost.');
  }

  // Create the corresponding GeneratedAssets record.
  const asset = await assetService.createGeneratedAsset({
    name: fileName,
    userId: job.userId,
    projectId: job.projectId || undefined,
    jobId: job.id,
    type: 'export',
    storageKey: savedMedia.key,
    contentType: 'video/mp4',
    fileSize: savedMedia.size || download.buffer.length,
    duration: job.duration || undefined,
    provider: job.provider || 'render-worker'
  });

  if (!asset || !asset.id) {
    throw new Error(
      'The video was saved, but its GeneratedAssets record could not be confirmed.'
    );
  }

  if (isLockLost()) {
    throw new Error('Render monitoring lock was lost.');
  }

  // Mark the original Airtable job as completed.
  const completedJob = await jobQueue.updateJob(job.id, {
    status: 'Completed',
    progress: 100,
    storageKey: savedMedia.key,
    videoUrl: asset.fileUrl || null,
    error: null,
    completedAt: new Date().toISOString(),
    outputPayload: {
      taskId: job.providerTaskId,
      storageKey: savedMedia.key,
      fileUrl: asset.fileUrl || null,
      contentType: 'video/mp4',
      fileSize: savedMedia.size || download.buffer.length,
      assetId: asset.id
    }
  });

  return {
    success: true,
    recovered: false,
    job: completedJob,
    asset
  };
}

async function monitorRenderLocked(job, isLockLost) {
  validateJob(job);

  if (typeof isLockLost !== 'function') {
    throw new Error('Render lock status checker is required.');
  }

  if (job.status !== 'Processing') {
    return {
      success: true,
      skipped: true,
      reason: 'JOB_NOT_PROCESSING',
      jobId: job.id,
      status: job.status
    };
  }

  if (isLockLost()) {
    throw new Error('Render monitoring lock was lost.');
  }

  const renderStatus = await getRenderStatus(
    job.providerTaskId
  );

  if (!renderStatus || renderStatus.success !== true) {
    throw new Error('Could not retrieve render worker status.');
  }

  if (isLockLost()) {
    throw new Error('Render monitoring lock was lost.');
  }

  const status = normalizeStatus(renderStatus.status);

  if (
    status === 'queued' ||
    status === 'processing'
  ) {
    const progress = Number(renderStatus.progress);

    const updates = {
      workerHeartbeatAt: new Date().toISOString()
    };

    if (Number.isFinite(progress)) {
      updates.progress = Math.max(
        1,
        Math.min(99, progress)
      );
    }

    const updatedJob = await jobQueue.updateJob(
      job.id,
      updates
    );

    return {
      success: true,
      completed: false,
      jobId: job.id,
      status: renderStatus.status,
      progress: updatedJob.progress
    };
  }

  if (
    status === 'failed' ||
    status === 'error'
  ) {
    const errorMessage =
      renderStatus.error ||
      'The render worker failed to generate the video.';

    const failedJob = await jobQueue.updateJob(
      job.id,
      {
        status: 'Failed',
        error: String(errorMessage),
        workerHeartbeatAt: new Date().toISOString()
      }
    );

    return {
      success: false,
      jobId: job.id,
      status: 'Failed',
      error: failedJob.error
    };
  }

  if (status === 'cancelled' || status === 'canceled') {
    const cancelledJob = await jobQueue.updateJob(
      job.id,
      {
        status: 'Cancelled',
        error: 'Render task was cancelled by the render worker.'
      }
    );

    return {
      success: false,
      jobId: job.id,
      status: cancelledJob.status
    };
  }

  if (status === 'completed' || status === 'succeeded') {
    return saveCompletedRender(job, isLockLost);
  }

  throw new Error(
    `Unknown render worker status: ${renderStatus.status}`
  );
}

async function monitorRender(jobOrId) {
  const job = typeof jobOrId === 'string'
    ? await jobQueue.getJob(jobOrId)
    : jobOrId;

  validateJob(job);

  if (job.status !== 'Processing') {
    return {
      success: true,
      skipped: true,
      reason: 'JOB_NOT_PROCESSING',
      jobId: job.id,
      status: job.status
    };
  }

  return withLock(
    `render-${job.id}`,
    async ({ isLockLost }) => {
      return monitorRenderLocked(job, isLockLost);
    }
  );
}

module.exports = {
  monitorRender,
  monitorRenderLocked,
  saveCompletedRender
};
