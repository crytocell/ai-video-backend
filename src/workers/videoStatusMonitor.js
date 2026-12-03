
'use strict';

const net = require('net');

const env = require('../config/env');
const jobQueue = require('../services/jobQueue');
const mediaService = require('../services/mediaService');
const assetService = require('../services/assetService');

const huggingfaceLtx = require('../providers/video/huggingfaceLtx');
const lightningWorker = require('../providers/video/lightningWorker');

const {
  withLock
} = require('../services/workerLock');

const MAX_VIDEO_SIZE =
  Number(env.MAX_VIDEO_SIZE) || 100 * 1024 * 1024;

const ALLOWED_VIDEO_TYPES = [
  'video/mp4',
  'video/webm'
];

function normalizeStatus(value) {
  const status = String(value || '').toLowerCase();

  if (
    [
      'completed',
      'complete',
      'succeeded',
      'success',
      'finished',
      'done'
    ].includes(status)
  ) {
    return 'Completed';
  }

  if (
    [
      'failed',
      'error',
      'cancelled',
      'canceled'
    ].includes(status)
  ) {
    return 'Failed';
  }

  return 'Processing';
}

function getProviderAdapter(provider) {
  const name = String(provider || '')
    .toLowerCase()
    .trim();

  if (
    [
      'huggingface',
      'huggingface-ltx',
      'hf',
      'ltx',
      'ltx-video'
    ].includes(name)
  ) {
    return {
      name: 'huggingface-ltx',
      client: huggingfaceLtx,
      baseUrl: env.HF_VIDEO_SPACE_URL
    };
  }

  if (
    [
      'lightning',
      'lightning-worker',
      'gpu-worker'
    ].includes(name)
  ) {
    return {
      name: 'lightning-worker',
      client: lightningWorker,
      baseUrl: env.LIGHTNING_WORKER_URL
    };
  }

  throw new Error(
    `Unsupported video provider: ${provider || 'not specified'}`
  );
}

function isPrivateHostname(hostname) {
  const host = String(hostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '');

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1'
  ) {
    return true;
  }

  const ipVersion = net.isIP(host);

  if (ipVersion === 4) {
    const parts = host.split('.').map(Number);

    const [a, b] = parts;

    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a >= 224)
    );
  }

  if (ipVersion === 6) {
    return (
      host === '::1' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe8') ||
      host.startsWith('fe9') ||
      host.startsWith('fea') ||
      host.startsWith('feb') ||
      host.startsWith('::ffff:')
    );
  }

  return false;
}

function validateOutputUrl(outputUrl, providerBaseUrl) {
  if (!outputUrl || !providerBaseUrl) {
    throw new Error(
      'Video output URL or provider endpoint is missing.'
    );
  }

  let output;
  let provider;

  try {
    output = new URL(outputUrl);
    provider = new URL(providerBaseUrl);
  } catch (error) {
    throw new Error('Invalid video output URL.');
  }

  if (output.protocol !== 'https:') {
    throw new Error(
      'Video output must use HTTPS.'
    );
  }

  if (provider.protocol !== 'https:') {
    throw new Error(
      'Configured video provider must use HTTPS.'
    );
  }

  if (
    output.hostname.toLowerCase() !==
    provider.hostname.toLowerCase()
  ) {
    throw new Error(
      'Video output hostname does not match the configured provider.'
    );
  }

  if (
    isPrivateHostname(output.hostname) ||
    isPrivateHostname(provider.hostname)
  ) {
    throw new Error(
      'Private or local video output hosts are not allowed.'
    );
  }

  if (output.username || output.password) {
    throw new Error(
      'Video output URLs cannot contain credentials.'
    );
  }

  return output.toString();
}

function getOutputUrl(result = {}) {
  const output = result.output;

  if (typeof output === 'string') {
    return output;
  }

  return (
    result.outputUrl ||
    result.videoUrl ||
    result.downloadUrl ||
    result.url ||
    output?.url ||
    output?.videoUrl ||
    result.video?.url ||
    null
  );
}

function getVideoBase64(result = {}) {
  return (
    result.videoBase64 ||
    result.outputBase64 ||
    result.base64 ||
    result.video?.base64 ||
    result.output?.base64 ||
    null
  );
}

function getVideoBuffer(result = {}) {
  if (Buffer.isBuffer(result.buffer)) {
    return result.buffer;
  }

  if (Buffer.isBuffer(result.videoBuffer)) {
    return result.videoBuffer;
  }

  if (Buffer.isBuffer(result.outputBuffer)) {
    return result.outputBuffer;
  }

  if (Buffer.isBuffer(result.video)) {
    return result.video;
  }

  return null;
}

function getContentType(result = {}) {
  const contentType = String(
    result.contentType ||
    result.mimeType ||
    result.video?.contentType ||
    result.output?.contentType ||
    'video/mp4'
  ).split(';')[0].trim().toLowerCase();

  if (!ALLOWED_VIDEO_TYPES.includes(contentType)) {
    throw new Error(
      `Unsupported generated video type: ${contentType}`
    );
  }

  return contentType;
}

function getTaskId(job) {
  return (
    job?.providerTaskId ||
    job?.taskId ||
    null
  );
}

async function downloadProviderVideo(outputUrl, providerBaseUrl) {
  const safeUrl = validateOutputUrl(
    outputUrl,
    providerBaseUrl
  );

  const response = await fetch(safeUrl, {
    method: 'GET',
    redirect: 'error',
    headers: {
      Accept: 'video/mp4, video/webm'
    },
    signal: AbortSignal.timeout(
      Number(env.PROVIDER_TIMEOUT_MS) || 180000
    )
  });

  if (!response.ok) {
    throw new Error(
      `Video download failed with HTTP ${response.status}.`
    );
  }

  const contentLength = Number(
    response.headers.get('content-length') || 0
  );

  if (
    contentLength > 0 &&
    contentLength > MAX_VIDEO_SIZE
  ) {
    throw new Error(
      'Generated video exceeds the maximum allowed file size.'
    );
  }

  const contentType = String(
    response.headers.get('content-type') || ''
  ).split(';')[0].trim().toLowerCase();

  if (!ALLOWED_VIDEO_TYPES.includes(contentType)) {
    throw new Error(
      `Provider returned an unsupported video type: ${contentType || 'unknown'}.`
    );
  }

  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  if (!buffer.length) {
    throw new Error(
      'Provider returned an empty video file.'
    );
  }

  if (buffer.length > MAX_VIDEO_SIZE) {
    throw new Error(
      'Generated video exceeds the maximum allowed file size.'
    );
  }

  return {
    buffer,
    contentType,
    size: buffer.length
  };
}

async function getSavedVideo(job) {
  if (!job.storageKey) {
    return null;
  }

  return mediaService.retrieveMedia({
    userId: job.userId,
    key: job.storageKey
  });
}

async function getVideoData(result, adapter) {
  let buffer = getVideoBuffer(result);
  let contentType = getContentType(result);

  if (!buffer) {
    const base64 = getVideoBase64(result);

    if (base64) {
      buffer = Buffer.from(base64, 'base64');

      if (!buffer.length) {
        throw new Error(
          'Provider returned invalid Base64 video data.'
        );
      }
    }
  }

  if (buffer) {
    if (buffer.length > MAX_VIDEO_SIZE) {
      throw new Error(
        'Generated video exceeds the maximum allowed file size.'
      );
    }

    return {
      buffer,
      contentType,
      size: buffer.length
    };
  }

  const outputUrl = getOutputUrl(result);

  if (!outputUrl) {
    throw new Error(
      'Completed video job did not provide video data or an output URL.'
    );
  }

  return downloadProviderVideo(
    outputUrl,
    adapter.baseUrl
  );
}

async function saveCompletedVideo(job, result = {}) {
  if (!job || !job.id || !job.userId) {
    throw new Error(
      'A valid video generation job is required.'
    );
  }

  const assetName = `Generated video ${job.id}`;

  // Recover an earlier upload if the worker failed after storage.
  let saved = await getSavedVideo(job);

  if (!saved || !saved.buffer) {
    const adapter = getProviderAdapter(job.provider);

    const video = await getVideoData(
      result,
      adapter
    );

    saved = await mediaService.saveMedia({
      userId: job.userId,
      category: 'videos',
      fileName: `flow-video-${job.id}.${video.contentType === 'video/webm' ? 'webm' : 'mp4'}`,
      contentType: video.contentType,
      buffer: video.buffer
    });

    if (!saved || !saved.key) {
      throw new Error(
        'Unable to save generated video to storage.'
      );
    }

    // Save the storage key before registering the asset.
    await jobQueue.updateJob(job.id, {
      storageKey: saved.key,
      workerHeartbeatAt: new Date().toISOString()
    });

    job.storageKey = saved.key;
  }

  // Avoid duplicate assets when a completion attempt is retried.
  let asset = await assetService.findGeneratedAsset({
  jobId: job.id,
  type: 'video',
  name: assetName,
  userId: job.userId
});

  if (!asset) {
    asset = await assetService.createGeneratedAsset({
      name: assetName,
      userId: job.userId,
      projectId: job.projectId,
      jobId: job.id,
      sceneId: job.sceneId,
      type: 'video',
      storageKey: job.storageKey || saved.key,
      contentType: saved.contentType || 'video/mp4',
      fileSize: saved.size || saved.buffer?.length || null,
      duration: Number(job.duration) || null,
      provider: job.provider || 'unknown'
    });
  }

  const completedAt = new Date().toISOString();

  await jobQueue.updateJob(job.id, {
    status: 'Completed',
    progress: 100,
    storageKey: job.storageKey || saved.key,
    outputPayload: {
      assetId: asset.id,
      storageKey: job.storageKey || saved.key,
      contentType: saved.contentType || 'video/mp4',
      fileSize: saved.size || saved.buffer?.length || null
    },
    completedAt,
    workerHeartbeatAt: completedAt,
    error: null
  });

  return {
    success: true,
    status: 'Completed',
    jobId: job.id,
    asset
  };
}

async function monitorVideo(job) {
  if (!job || !job.id) {
    throw new Error(
      'A valid video generation job is required.'
    );
  }

  if (job.status !== 'Processing') {
    return {
      success: true,
      skipped: true,
      status: job.status
    };
  }

  const taskId = getTaskId(job);

  if (!taskId) {
    throw new Error(
      'Video generation job has no provider task ID.'
    );
  }

  const adapter = getProviderAdapter(job.provider);

  const result = await adapter.client.getTaskStatus(taskId);

  if (!result || typeof result !== 'object') {
    throw new Error(
      'Video provider returned an invalid status response.'
    );
  }

  let providerStatus = result.status || result.state;

  // Some providers return output data without a separate status field.
  if (
    !providerStatus &&
    (
      getOutputUrl(result) ||
      getVideoBase64(result) ||
      getVideoBuffer(result)
    )
  ) {
    providerStatus = 'completed';
  }

  const status = normalizeStatus(providerStatus);

  if (status === 'Failed') {
    const message =
      result.error ||
      result.message ||
      'Video generation failed.';

    await jobQueue.updateJob(job.id, {
      status: 'Failed',
      error: String(message),
      workerHeartbeatAt: new Date().toISOString()
    });

    return {
      success: false,
      status: 'Failed',
      jobId: job.id,
      message
    };
  }

  if (status === 'Completed') {
    return saveCompletedVideo(job, result);
  }

  const progress = Math.max(
    1,
    Math.min(99, Number(result.progress) || 1)
  );

  await jobQueue.updateJob(job.id, {
    status: 'Processing',
    progress,
    workerHeartbeatAt: new Date().toISOString(),
    error: null
  });

  return {
    success: true,
    pending: true,
    status: 'Processing',
    jobId: job.id,
    progress
  };
}

async function monitorVideoLocked(job) {
  if (!job || !job.id) {
    throw new Error(
      'A valid video generation job is required.'
    );
  }

  return withLock(
    `video-monitor-${job.id}`,
    async () => monitorVideo(job)
  );
}

module.exports = {
  normalizeStatus,
  getProviderAdapter,
  validateOutputUrl,
  downloadProviderVideo,
  getSavedVideo,
  saveCompletedVideo,
  monitorVideo,
  monitorVideoLocked
};
