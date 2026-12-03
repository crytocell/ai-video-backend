
'use strict';

const jobQueue = require('../services/jobQueue');
const mediaService = require('../services/mediaService');
const assetService = require('../services/assetService');

const huggingfaceLtx = require('../providers/video/huggingfaceLtx');
const lightningWorker = require('../providers/video/lightningWorker');

const { withLock } = require('../services/workerLock');

function getProviderAdapter(provider) {
  const name = String(provider || '').toLowerCase();

  if (
    name.includes('huggingface') ||
    name.includes('ltx') ||
    name === 'hf'
  ) {
    return huggingfaceLtx;
  }

  if (
    name.includes('lightning')
  ) {
    return lightningWorker;
  }

  throw new Error(`Unsupported video provider: ${provider}`);
}

function isCompleted(status) {
  return [
    'completed',
    'complete',
    'succeeded',
    'success'
  ].includes(status);
}

function isFailed(status) {
  return [
    'failed',
    'error',
    'cancelled',
    'canceled'
  ].includes(status);
}

function isPending(status) {
  return [
    'queued',
    'pending',
    'processing',
    'running',
    'starting'
  ].includes(status);
}

async function saveCompletedVideo(job, result) {
  let buffer;
  let contentType = result.contentType || 'video/mp4';

  if (Buffer.isBuffer(result.buffer)) {
    buffer = result.buffer;
  } else if (typeof result.videoBase64 === 'string') {
    buffer = Buffer.from(result.videoBase64, 'base64');
  } else if (typeof result.outputBase64 === 'string') {
    buffer = Buffer.from(result.outputBase64, 'base64');
  } else {
    throw new Error('Video provider returned no downloadable video data.');
  }

  if (!buffer.length) {
    throw new Error('Generated video is empty.');
  }

  const saved = await mediaService.saveMedia({
    userId: job.userId,
    category: 'videos',
    fileName: `flow-video-${job.id}.mp4`,
    contentType,
    buffer
  });

  const asset = await assetService.createGeneratedAsset({
    name: `Generated video ${job.id}`,
    userId: job.userId,
    projectId: job.projectId,
    jobId: job.id,
    sceneId: job.sceneId,
    type: 'video',
    storageKey: saved.key,
    contentType: saved.contentType,
    fileSize: saved.size,
    duration: job.duration,
    provider: job.provider
  });

  await jobQueue.updateJob(job.id, {
    status: 'Completed',
    progress: 100,
    storageKey: saved.key,
    outputPayload: {
      assetId: asset.id,
      storageKey: saved.key,
      contentType: saved.contentType,
      fileSize: saved.size
    },
    completedAt: new Date().toISOString(),
    error: null
  });

  return {
    success: true,
    asset
  };
}

async function monitorVideo(job) {
  if (
    !job ||
    !job.id ||
    !job.provider ||
    !job.providerTaskId
  ) {
    throw new Error('Incomplete video job information.');
  }

  const adapter = getProviderAdapter(job.provider);

  if (typeof adapter.getTaskStatus !== 'function') {
    throw new Error('Video provider does not support task status checks.');
  }

  const result = await adapter.getTaskStatus(job.providerTaskId);

  const status = String(
    result.status || result.state || ''
  ).toLowerCase();

  if (isCompleted(status)) {
    return saveCompletedVideo(job, result);
  }

  if (isFailed(status)) {
    await jobQueue.updateJob(job.id, {
      status: 'Failed',
      error: result.error || 'Video generation failed.',
      completedAt: new Date().toISOString()
    });

    return {
      success: false,
      status: 'Failed'
    };
  }

  if (isPending(status)) {
    await jobQueue.updateJob(job.id, {
      status: 'Processing',
      progress: Number.isFinite(Number(result.progress))
        ? Math.min(99, Math.max(0, Number(result.progress)))
        : job.progress || 0
    });

    return {
      success: true,
      pending: true,
      status
    };
  }

  return {
    success: true,
    pending: true,
    status: status || 'unknown'
  };
}

async function monitorVideoLocked(job) {
  return withLock(`video-${job.id}`, async () => {
    return monitorVideo(job);
  });
}

module.exports = {
  monitorVideo,
  monitorVideoLocked,
  saveCompletedVideo,
  getProviderAdapter
};
