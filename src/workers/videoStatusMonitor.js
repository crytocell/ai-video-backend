
'use strict';

const net = require('net');
const crypto = require('crypto');

const env = require('../config/env');
const { getTable } = require('../config/database');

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

const MAX_PROJECT_SCENES = 10;
const MAX_PROJECT_DURATION = 30;
const MAX_SCENE_DURATION = 8.5;

const ALLOWED_VIDEO_TYPES = [
  'video/mp4',
  'video/webm'
];

const ALLOWED_ASPECT_RATIOS = [
  '16:9',
  '9:16',
  '1:1'
];

// ============================================
// STATUS NORMALIZATION
// ============================================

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
      'cancelled',
      'canceled'
    ].includes(status)
  ) {
    return 'Cancelled';
  }

  if (
    [
      'failed',
      'error'
    ].includes(status)
  ) {
    return 'Failed';
  }

  return 'Processing';
}

// ============================================
// PROVIDER ADAPTER
// ============================================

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

// ============================================
// PRIVATE HOST VALIDATION
// ============================================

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
      a >= 224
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

// ============================================
// OUTPUT URL VALIDATION
// ============================================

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
  } catch {
    throw new Error('Invalid video output URL.');
  }

  if (
    output.protocol !== 'https:' ||
    provider.protocol !== 'https:'
  ) {
    throw new Error(
      'Video output and provider endpoints must use HTTPS.'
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

// ============================================
// OUTPUT URL EXTRACTION
// ============================================

function getOutputUrl(result = {}) {
  if (!result || typeof result !== 'object') {
    return null;
  }

  if (typeof result.outputUrl === 'string') {
    return result.outputUrl;
  }

  if (typeof result.videoUrl === 'string') {
    return result.videoUrl;
  }

  if (typeof result.downloadUrl === 'string') {
    return result.downloadUrl;
  }

  if (typeof result.url === 'string') {
    return result.url;
  }

  if (typeof result.output === 'string') {
    return result.output;
  }

  const nestedValues = [
    result.video,
    result.output,
    result.data
  ];

  for (const value of nestedValues) {
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = getOutputUrl(item);

        if (found) {
          return found;
        }
      }
    } else if (value && typeof value === 'object') {
      const found = getOutputUrl(value);

      if (found) {
        return found;
      }
    }
  }

  return null;
}

// ============================================
// VIDEO DATA EXTRACTION
// ============================================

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

// ============================================
// CONTENT TYPE VALIDATION
// ============================================

function getContentType(result = {}) {
  const contentType = String(
    result.contentType ||
    result.mimeType ||
    result.mime_type ||
    result.video?.contentType ||
    result.video?.mime_type ||
    result.output?.contentType ||
    result.output?.mime_type ||
    'video/mp4'
  )
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (!ALLOWED_VIDEO_TYPES.includes(contentType)) {
    throw new Error(
      `Unsupported generated video type: ${contentType}`
    );
  }

  return contentType;
}

// ============================================
// PROVIDER TASK ID
// ============================================

function getTaskId(job) {
  return (
    job?.providerTaskId ||
    job?.taskId ||
    null
  );
}

// ============================================
// DOWNLOAD PROVIDER VIDEO
// ============================================

async function downloadProviderVideo(
  outputUrl,
  providerBaseUrl
) {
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
  )
    .split(';')[0]
    .trim()
    .toLowerCase();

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

// ============================================
// RECOVER SAVED VIDEO
// ============================================

async function getSavedVideo(job) {
  if (!job.storageKey) {
    return null;
  }

  return mediaService.retrieveMedia({
    userId: job.userId,
    key: job.storageKey
  });
}

// ============================================
// GET VIDEO DATA
// ============================================

async function getVideoData(result, adapter) {
  let buffer = getVideoBuffer(result);
  const contentType = getContentType(result);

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

// ============================================
// ESCAPE AIRTABLE FORMULA STRINGS
// ============================================

function escapeFormulaString(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

// ============================================
// LINK SCENE AND QUEUE FINAL RENDER
// ============================================

async function completeSceneAndQueueRender(job, asset) {
  if (!job.projectId || !job.sceneId) {
    return {
      renderQueued: false,
      reason: 'PROJECT_OR_SCENE_ID_MISSING'
    };
  }

  if (
    !asset ||
    !asset.id ||
    asset.type !== 'video' ||
    String(asset.userId) !== String(job.userId) ||
    String(asset.projectId) !== String(job.projectId) ||
    String(asset.sceneId) !== String(job.sceneId) ||
    !asset.storageKey
  ) {
    throw new Error(
      'Generated video asset does not match its scene.'
    );
  }

  const projectTable = getTable('PROJECTS');
  const sceneTable = getTable('SCENES');

  const project = await projectTable.find(job.projectId);

  if (!project || !project.fields) {
    throw new Error('Project could not be found.');
  }

  if (
    String(project.fields.UserId) !== String(job.userId) ||
    String(project.fields.Status || 'Active').toLowerCase() !== 'active'
  ) {
    throw new Error(
      'Project ownership or status validation failed.'
    );
  }

  const scene = await sceneTable.find(job.sceneId);

  if (
    !scene ||
    String(scene.fields.UserId) !== String(job.userId) ||
    String(scene.fields.ProjectId) !== String(job.projectId)
  ) {
    throw new Error(
      'Scene ownership validation failed.'
    );
  }

  // Link the generated asset to its scene.
  await sceneTable.update([
    {
      id: scene.id,
      fields: {
        VideoAssetId: asset.id,
        Status: 'Completed'
      }
    }
  ]);

  // Retrieve all project scenes in scene-number order.
  const formula =
    `AND(` +
    `{UserId}='${escapeFormulaString(job.userId)}',` +
    `{ProjectId}='${escapeFormulaString(job.projectId)}'` +
    `)`;

  const sceneRecords = await sceneTable.select({
    filterByFormula: formula,
    sort: [
      {
        field: 'SceneNumber',
        direction: 'asc'
      }
    ],
    pageSize: 100
  }).all();

  if (!sceneRecords.length) {
    throw new Error(
      'No scenes were found for this project.'
    );
  }

  if (sceneRecords.length > MAX_PROJECT_SCENES) {
    throw new Error(
      'Project exceeds the maximum scene count.'
    );
  }

  // Wait until every scene has a completed video.
  const completedScenes = sceneRecords.filter(record => {
    const fields = record.fields || {};

    return (
      String(fields.Status || '').toLowerCase() === 'completed' &&
      Boolean(fields.VideoAssetId)
    );
  });

  if (completedScenes.length !== sceneRecords.length) {
    return {
      renderQueued: false,
      waiting: true,
      completedScenes: completedScenes.length,
      totalScenes: sceneRecords.length
    };
  }

  const orderedScenes = [...sceneRecords].sort(
    (a, b) =>
      Number(a.fields.SceneNumber || 0) -
      Number(b.fields.SceneNumber || 0)
  );

  const renderScenes = [];
  let totalDuration = 0;

  for (const record of orderedScenes) {
    const fields = record.fields || {};
    const sceneDuration = Number(fields.Duration);

    if (
      !Number.isFinite(sceneDuration) ||
      sceneDuration <= 0 ||
      sceneDuration > MAX_SCENE_DURATION
    ) {
      throw new Error(
        `Scene ${fields.SceneNumber} has an invalid duration.`
      );
    }

    const videoAsset = await assetService.getAssetById(
      fields.VideoAssetId
    );

    if (
      !videoAsset ||
      videoAsset.type !== 'video' ||
      String(videoAsset.userId) !== String(job.userId) ||
      String(videoAsset.projectId) !== String(job.projectId) ||
      String(videoAsset.sceneId) !== String(record.id) ||
      !videoAsset.storageKey ||
      !videoAsset.storageKey.startsWith(`${job.userId}/`)
    ) {
      throw new Error(
        `Scene ${fields.SceneNumber} has an invalid video asset.`
      );
    }

    totalDuration += sceneDuration;

    renderScenes.push({
      sceneNumber: Number(fields.SceneNumber) || 1,
      duration: sceneDuration,
      videoStorageKey: videoAsset.storageKey,
      audioTracks: []
    });
  }

  if (totalDuration > MAX_PROJECT_DURATION) {
    throw new Error(
      'Project duration exceeds the 30-second render limit.'
    );
  }

  const aspectRatio =
    project.fields.AspectRatio || '16:9';

  if (!ALLOWED_ASPECT_RATIOS.includes(aspectRatio)) {
    throw new Error(
      'Project has an unsupported aspect ratio.'
    );
  }

  // Create a stable idempotency key for this exact set of scene assets.
  const sceneIdentity = orderedScenes.map(record => {
    return [
      record.id,
      record.fields.VideoAssetId
    ].join(':');
  }).join('|');

  const identityHash = crypto
    .createHash('sha256')
    .update(sceneIdentity)
    .digest('hex');

  const idempotencyKey =
    `project-render:${job.projectId}:${identityHash}`;

  // Lock the project while creating its render job.
  const lockResult = await withLock(
    `project-render-${job.projectId}`,
    async ({ isLockLost }) => {
      if (isLockLost()) {
        throw new Error(
          'Project render lock was lost.'
        );
      }

      const creation = await jobQueue.createJob({
        userId: job.userId,
        projectId: job.projectId,
        jobType: 'render',
        provider: 'render-worker',
        duration: totalDuration,
        aspectRatio,
        idempotencyKey,
        payload: {
          format: 'mp4',
          aspectRatio,
          totalDuration,
          scenes: renderScenes
        }
      });

      if (isLockLost()) {
        throw new Error(
          'Project render lock was lost.'
        );
      }

      const renderJob = creation?.job;

      if (!renderJob || !renderJob.id) {
        throw new Error(
          'Render job could not be created.'
        );
      }

      return {
        renderQueued: true,
        existing: Boolean(creation.existing),
        renderJobId: renderJob.id,
        status: renderJob.status,
        sceneCount: renderScenes.length,
        totalDuration
      };
    }
  );

  if (!lockResult || lockResult.acquired === false) {
    return {
      renderQueued: false,
      waiting: true,
      reason: 'PROJECT_RENDER_LOCK_UNAVAILABLE'
    };
  }

  if (lockResult.lockLost) {
    throw new Error(
      'Project render lock was lost.'
    );
  }

  return lockResult.result;
}

// ============================================
// SAVE COMPLETED VIDEO
// ============================================

async function saveCompletedVideo(job, result = {}) {
  if (!job || !job.id || !job.userId) {
    throw new Error(
      'A valid video generation job is required.'
    );
  }

  const assetName = `Generated video ${job.id}`;

  // Recover an earlier upload if the worker failed after storage.
  let saved = await getSavedVideo(job);

  let storageKey = job.storageKey || null;

  let contentType =
    saved?.metadata?.contentType ||
    saved?.metadata?.mimeType ||
    null;

  let fileSize =
    saved?.metadata?.size ||
    null;

  if (!saved || !saved.buffer) {
    const adapter = getProviderAdapter(job.provider);

    const video = await getVideoData(
      result,
      adapter
    );

    const fileExtension =
      video.contentType === 'video/webm'
        ? 'webm'
        : 'mp4';

    const uploaded = await mediaService.saveMedia({
      userId: job.userId,
      category: 'videos',
      fileName: `flow-video-${job.id}.${fileExtension}`,
      contentType: video.contentType,
      buffer: video.buffer
    });

    if (
      !uploaded ||
      !uploaded.success ||
      !uploaded.key
    ) {
      throw new Error(
        'Unable to save generated video to storage.'
      );
    }

    storageKey = uploaded.key;
    contentType =
      uploaded.contentType || video.contentType;

    fileSize = uploaded.size || video.size;

    // Save the storage key before registering the asset.
    await jobQueue.updateJob(job.id, {
      storageKey,
      workerHeartbeatAt: new Date().toISOString()
    });

    job.storageKey = storageKey;
  }

  if (!storageKey) {
    throw new Error(
      'Generated video has no valid storage key.'
    );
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
      storageKey,
      contentType: contentType || 'video/mp4',
      fileSize,
      duration: Number(job.duration) || null,
      provider: job.provider || 'unknown'
    });
  }

  if (!asset || !asset.id) {
    throw new Error(
      'Unable to register generated video asset.'
    );
  }

  const completedAt = new Date().toISOString();

  await jobQueue.updateJob(job.id, {
    status: 'Completed',
    progress: 100,
    storageKey,
    outputPayload: {
      assetId: asset.id,
      storageKey,
      contentType: contentType || 'video/mp4',
      fileSize
    },
    completedAt,
    workerHeartbeatAt: completedAt,
    error: null
  });

  // Link this completed scene and check whether final rendering can begin.
  const renderResult = await completeSceneAndQueueRender(
    job,
    asset
  );

  return {
    success: true,
    status: 'Completed',
    jobId: job.id,
    asset,
    render: renderResult
  };
}

// ============================================
// MONITOR VIDEO
// ============================================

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

  // Handle failed and cancelled provider tasks separately.
  if (
    status === 'Failed' ||
    status === 'Cancelled'
  ) {
    const message =
      result.error ||
      result.message ||
      (
        status === 'Cancelled'
          ? 'Video generation was cancelled.'
          : 'Video generation failed.'
      );

    await jobQueue.updateJob(job.id, {
      status,
      error: String(message),
      workerHeartbeatAt: new Date().toISOString()
    });

    return {
      success: status === 'Cancelled',
      status,
      jobId: job.id,
      message
    };
  }

  // Save completed provider output.
  if (status === 'Completed') {
    return saveCompletedVideo(job, result);
  }

  // Provider is still processing.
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

// ============================================
// LOCKED VIDEO MONITOR
// ============================================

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

// ============================================
// EXPORTS
// ============================================

module.exports = {
  normalizeStatus,
  getProviderAdapter,
  validateOutputUrl,
  downloadProviderVideo,
  getSavedVideo,
  saveCompletedVideo,
  completeSceneAndQueueRender,
  monitorVideo,
  monitorVideoLocked
};
