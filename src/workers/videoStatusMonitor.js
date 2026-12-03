
'use strict';

const jobQueue = require('../services/jobQueue');
const mediaService = require('../services/mediaService');
const assetService = require('../services/assetService');
const env = require('../config/env');

const huggingfaceLtx = require('../providers/video/huggingfaceLtx');
const lightningWorker = require('../providers/video/lightningWorker');

const { withLock } = require('../services/workerLock');

const MAX_DOWNLOAD_SIZE = env.MAX_VIDEO_SIZE || 100 * 1024 * 1024;

function getProviderAdapter(provider) {
  const name = String(provider || '').toLowerCase();

  if (
    name.includes('huggingface') ||
    name.includes('ltx') ||
    name === 'hf'
  ) {
    return {
      adapter: huggingfaceLtx,
      baseUrl: env.HF_VIDEO_SPACE_URL
    };
  }

  if (name.includes('lightning')) {
    return {
      adapter: lightningWorker,
      baseUrl: env.LIGHTNING_WORKER_URL
    };
  }

  throw new Error(`Unsupported video provider: ${provider}`);
}

function isPrivateIPv4(hostname) {
  const parts = hostname.split('.').map(Number);

  if (
    parts.length !== 4 ||
    parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return false;
  }

  const [a, b] = parts;

  return (
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a === 0
  );
}

function validateOutputUrl(outputUrl, baseUrl) {
  if (!baseUrl || !outputUrl) {
    throw new Error('Video output URL or provider URL is missing.');
  }

  const trustedBase = new URL(baseUrl);
  const target = new URL(outputUrl, trustedBase);

  const localDevelopment =
    env.NODE_ENV !== 'production' &&
    ['localhost', '127.0.0.1', '::1'].includes(target.hostname);

  if (
    target.protocol !== 'https:' &&
    !(localDevelopment && target.protocol === 'http:')
  ) {
    throw new Error('Video output must use HTTPS.');
  }

  if (
    target.hostname !== trustedBase.hostname ||
    target.port !== trustedBase.port ||
    target.username ||
    target.password ||
    isPrivateIPv4(target.hostname)
  ) {
    throw new Error('Video output URL is not from the configured provider.');
  }

  return target;
}

async function downloadProviderVideo(outputUrl, baseUrl) {
  const target = validateOutputUrl(outputUrl, baseUrl);

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    env.PROVIDER_TIMEOUT_MS || 180000
  );

  try {
    const response = await fetch(target.toString(), {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error(
        `Video download failed with HTTP ${response.status}.`
      );
    }

    const contentType = (
      response.headers.get('content-type') || ''
    ).split(';')[0].trim().toLowerCase();

    const allowedTypes = [
      'video/mp4',
      'video/webm'
    ];

    if (!allowedTypes.includes(contentType)) {
      throw new Error('Provider returned an unsupported video format.');
    }

    const contentLength = Number(
      response.headers.get('content-length')
    );

    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_DOWNLOAD_SIZE
    ) {
      throw new Error('Generated video exceeds the maximum file size.');
    }

    const arrayBuffer = await response.arrayBuffer();

    if (arrayBuffer.byteLength === 0) {
      throw new Error('Downloaded video is empty.');
    }

    if (arrayBuffer.byteLength > MAX_DOWNLOAD_SIZE) {
      throw new Error('Generated video exceeds the maximum file size.');
    }

    return {
      buffer: Buffer.from(arrayBuffer),
      contentType
    };
  } finally {
    clearTimeout(timeout);
  }
}

function decodeBase64Video(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Invalid Base64 video data.');
  }

  const cleaned = value.replace(/^data:video\/[^;]+;base64,/, '');

  if (
    !/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned) ||
    cleaned.length % 4 !== 0
  ) {
    throw new Error('Provider returned malformed Base64 video data.');
  }

  const buffer = Buffer.from(cleaned, 'base64');

  if (!buffer.length || buffer.length > MAX_DOWNLOAD_SIZE) {
    throw new Error('Generated video is empty or exceeds the file size limit.');
  }

  return buffer;
}

async function getVideoOutput(job, result, baseUrl) {
  if (Buffer.isBuffer(result.buffer)) {
    return {
      buffer: result.buffer,
      contentType: result.contentType || 'video/mp4'
    };
  }

  const base64 =
    result.videoBase64 ||
    result.outputBase64;

  if (base64) {
    return {
      buffer: decodeBase64Video(base64),
      contentType: result.contentType || 'video/mp4'
    };
  }

  const outputUrl =
    result.outputUrl ||
    result.videoUrl ||
    result.url ||
    (typeof result.output === 'string' ? result.output : null);

  if (outputUrl) {
    return downloadProviderVideo(outputUrl, baseUrl);
  }

  throw new Error(
    `Provider did not return video data for job ${job.id}.`
  );
}

function normalizeStatus(result) {
  return String(
    result.status || result.state || ''
  ).toLowerCase();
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

async function saveCompletedVideo(job, result, baseUrl) {
  const output = await getVideoOutput(job, result, baseUrl);

  if (!Buffer.isBuffer(output.buffer) || !output.buffer.length) {
    throw new Error('Generated video is invalid.');
  }

  const saved = await mediaService.saveMedia({
    userId: job.userId,
    category: 'videos',
    fileName: `flow-video-${job.id}.mp4`,
    contentType: output.contentType,
    buffer: output.buffer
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
    status: 'Completed',
    asset
  };
}

async function monitorVideo(job) {
  if (
    !job ||
    !job.id ||
    !job.userId ||
    !job.provider ||
    !job.providerTaskId
  ) {
    throw new Error('Incomplete video job information.');
  }

  const { adapter, baseUrl } = getProviderAdapter(job.provider);

  if (typeof adapter.getTaskStatus !== 'function') {
    throw new Error('Video provider does not support task status checks.');
  }

  const result = await adapter.getTaskStatus(job.providerTaskId);
  const status = normalizeStatus(result);

  if (isCompleted(status)) {
    return saveCompletedVideo(job, result, baseUrl);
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
  getProviderAdapter,
  downloadProviderVideo,
  validateOutputUrl
};
