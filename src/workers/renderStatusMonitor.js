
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

async function saveCompletedRender(job, status) {
  const outputUrl =
    status.outputUrl ||
    status.videoUrl ||
    status.url;

  if (!outputUrl) {
    throw new Error('Completed render did not return an output URL.');
  }

  const downloaded = await downloadRenderOutput(outputUrl);

  if (!downloaded || !Buffer.isBuffer(downloaded.buffer)) {
    throw new Error('Unable to download completed render.');
  }

  const saved = await mediaService.saveMedia({
    userId: job.userId,
    category: 'exports',
    fileName: `flow-render-${job.id}.mp4`,
    contentType: downloaded.contentType || 'video/mp4',
    buffer: downloaded.buffer
  });

  let asset;

  try {
    asset = await assetService.createGeneratedAsset({
      name: `Completed video ${job.id}`,
      userId: job.userId,
      projectId: job.projectId,
      jobId: job.id,
      sceneId: job.sceneId,
      type: 'video',
      storageKey: saved.key,
      contentType: saved.contentType,
      fileSize: saved.size,
      duration: status.duration,
      provider: job.provider || 'render-worker'
    });
  } catch (error) {
    // Keep the saved media. Do not delete a completed video
    // merely because Airtable asset registration failed.
    console.error('Render asset registration failed:', error);
    throw error;
  }

  await jobQueue.updateJob(job.id, {
    status: 'Completed',
    progress: 100,
    storageKey: saved.key,
    videoUrl: null,
    outputPayload: {
      assetId: asset.id,
      storageKey: saved.key,
      contentType: saved.contentType,
      fileSize: saved.size
    },
    error: null,
    completedAt: new Date().toISOString()
  });

  return {
    success: true,
    asset,
    storageKey: saved.key
  };
}

async function monitorRender(job) {
  if (!job || !job.id || !job.providerTaskId) {
    throw new Error('A valid render job and provider task ID are required.');
  }

  if (job.status !== 'Processing') {
    return {
      success: false,
      skipped: true,
      reason: 'Job is not processing.'
    };
  }

  const status = await getRenderStatus(job.providerTaskId);

  const currentStatus = String(
    status.status || status.state || ''
  ).toLowerCase();

  if (
    ['completed', 'complete', 'succeeded', 'success'].includes(currentStatus)
  ) {
    return saveCompletedRender(job, status);
  }

  if (
    ['failed', 'error', 'cancelled', 'canceled'].includes(currentStatus)
  ) {
    await jobQueue.updateJob(job.id, {
      status: 'Failed',
      error: status.error || 'Render provider failed.',
      completedAt: new Date().toISOString()
    });

    return {
      success: false,
      status: 'Failed'
    };
  }

  await jobQueue.updateJob(job.id, {
    status: 'Processing',
    progress: Number.isFinite(Number(status.progress))
      ? Math.min(99, Math.max(0, Number(status.progress)))
      : job.progress || 0
  });

  return {
    success: true,
    pending: true,
    status: currentStatus || 'processing'
  };
}

async function monitorRenderLocked(job) {
  return withLock(`render-${job.id}`, async () => {
    return monitorRender(job);
  });
}

module.exports = {
  monitorRender,
  monitorRenderLocked,
  saveCompletedRender
};
