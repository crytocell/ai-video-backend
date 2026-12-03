
'use strict';

const jobQueue = require('../services/jobQueue');
const mediaService = require('../services/mediaService');
const assetService = require('../services/assetService');

const {
  getRenderStatus
} = require('../services/videoRendering');

const {
  downloadRenderOutput
} = require('../providers/video/renderWorker');

const {
  withLock
} = require('../services/workerLock');

const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;

const ACTIVE_STATUSES = [
  'Queued',
  'Processing',
  'Pending'
];

const FAILED_STATUSES = [
  'Failed',
  'Error',
  'Cancelled'
];

// ============================================
// HELPERS
// ============================================

function normalizeStatus(status) {
  return String(status || '')
    .trim()
    .toLowerCase();
}

function isCompleted(status) {
  return normalizeStatus(status) === 'completed';
}

function isFailed(status) {
  return FAILED_STATUSES.some(
    (value) =>
      normalizeStatus(value) === normalizeStatus(status)
  );
}

function isActive(status) {
  return ACTIVE_STATUSES.some(
    (value) =>
      normalizeStatus(value) === normalizeStatus(status)
  );
}

function getJobTaskId(job) {
  return String(
    job.providerTaskId ||
    job.ProviderTaskId ||
    ''
  ).trim();
}

function getJobUserId(job) {
  return String(
    job.userId ||
    job.UserId ||
    ''
  ).trim();
}

function getJobId(job) {
  return String(
    job.id ||
    job.jobId ||
    ''
  ).trim();
}

function getExistingStorageKey(job) {
  return String(
    job.storageKey ||
    job.StorageKey ||
    ''
  ).trim();
}

function getOutputPayload(job) {
  return job.outputPayload ||
    job.OutputPayload ||
    {};
}

function getErrorMessage(error) {
  return error && error.message
    ? error.message
    : 'Render failed unexpectedly.';
}

function validateDownloadedVideo(download) {
  if (!download || !Buffer.isBuffer(download.buffer)) {
    throw new Error(
      'Render worker returned invalid video data.'
    );
  }

  if (!download.buffer.length) {
    throw new Error(
      'Rendered video is empty.'
    );
  }

  if (download.buffer.length > MAX_DOWNLOAD_BYTES) {
    throw new Error(
      'Rendered video exceeds the 100 MB limit.'
    );
  }

  if (
    download.contentType &&
    download.contentType !== 'video/mp4'
  ) {
    throw new Error(
      'Rendered video has an unsupported content type.'
    );
  }

  if (
    download.buffer.length < 12 ||
    download.buffer.toString('ascii', 4, 8) !== 'ftyp'
  ) {
    throw new Error(
      'Downloaded file is not a valid MP4.'
    );
  }
}

// ============================================
// SAVE VIDEO TO FLOW STORAGE
// ============================================

async function saveRenderedVideo(job, taskId) {
  const userId = getJobUserId(job);

  if (!userId) {
    throw new Error(
      'Cannot save rendered video without a user ID.'
    );
  }

  const jobId = getJobId(job);

  if (!jobId) {
    throw new Error(
      'Cannot save rendered video without a generation job ID.'
    );
  }

  const existingKey = getExistingStorageKey(job);

  // Recover an upload that succeeded before a previous
  // monitor cycle failed to update Airtable.
  if (existingKey) {
    const existingMedia = await mediaService.retrieveMedia({
      userId,
      key: existingKey
    });

    if (
      existingMedia &&
      Buffer.isBuffer(existingMedia.buffer) &&
      existingMedia.buffer.length > 0
    ) {
      return {
        storageKey: existingKey,
        size: existingMedia.buffer.length,
        contentType: 'video/mp4',
        recovered: true
      };
    }
  }

  const taskId = String(taskId);

  const download = await downloadRenderOutput(taskId);

  validateDownloadedVideo(download);

  const fileName = `render-${jobId}.mp4`;

  const saved = await mediaService.saveMedia({
    userId,
    category: 'exports',
    fileName,
    contentType: 'video/mp4',
    buffer: download.buffer
  });

  const storageKey = String(
    saved && (saved.key || saved.storageKey) || ''
  ).trim();

  if (!storageKey) {
    throw new Error(
      'Media storage did not return a storage key.'
    );
  }

  return {
    storageKey,
    size: Number(saved.size) || download.buffer.length,
    contentType: 'video/mp4',
    recovered: false
  };
}

// ============================================
// REGISTER GENERATED ASSET
// ============================================

async function registerGeneratedAsset(
  job,
  savedVideo,
  renderStatus
) {
  const jobId = getJobId(job);
  const userId = getJobUserId(job);

  const assetName = `Rendered video ${jobId}`;

  const existing = await assetService.findGeneratedAsset({
    jobId,
    type: 'video',
    name: assetName
  });

  if (existing) {
    return existing;
  }

  const outputPayload = getOutputPayload(job);

  const duration = Number(
    renderStatus.duration ||
    outputPayload.duration ||
    job.duration ||
    0
  );

  return assetService.createGeneratedAsset({
    name: assetName,
    userId,
    projectId: job.projectId || null,
    jobId,
    sceneId: job.sceneId || null,
    type: 'video',
    fileUrl: null,
    storageKey: savedVideo.storageKey,
    contentType: 'video/mp4',
    fileSize: savedVideo.size,
    duration: duration > 0 ? duration : null,
    provider: 'render-worker'
  });
}

// ============================================
// MARK JOB AS FAILED
// ============================================

async function markRenderFailed(jobId, message) {
  const job = await jobQueue.getJob(jobId);

  if (!job) {
    return null;
  }

  if (
    job.status === 'Completed' ||
    job.status === 'Cancelled'
  ) {
    return job;
  }

  return jobQueue.updateJob(jobId, {
    status: 'Failed',
    error: message,
    completedAt: new Date().toISOString(),
    workerHeartbeatAt: new Date().toISOString()
  });
}

// ============================================
// COMPLETE RENDER JOB
// ============================================

async function completeRenderJob(
  job,
  taskId,
  renderStatus
) {
  const jobId = getJobId(job);

  const savedVideo = await saveRenderedVideo(
    job,
    taskId
  );

  // Persist the storage key before registering the asset.
  // If a later step fails, the next monitor cycle can
  // recover the stored video without downloading it again.
  await jobQueue.updateJob(jobId, {
    storageKey: savedVideo.storageKey,
    workerHeartbeatAt: new Date().toISOString()
  });

  const asset = await registerGeneratedAsset(
    job,
    savedVideo,
    renderStatus
  );

  const previousOutput = getOutputPayload(job);

  const outputPayload = {
    ...previousOutput,
    taskId,
    provider: 'render-worker',
    storageKey: savedVideo.storageKey,
    contentType: 'video/mp4',
    fileSize: savedVideo.size,
    duration: Number(
      renderStatus.duration ||
      previousOutput.duration ||
      job.duration ||
      0
    ) || null,
    assetId: asset && asset.id
      ? asset.id
      : null,
    completedAt: new Date().toISOString()
  };

  return jobQueue.updateJob(jobId, {
    status: 'Completed',
    progress: 100,
    storageKey: savedVideo.storageKey,
    outputPayload,
    error: null,
    completedAt: new Date().toISOString(),
    workerHeartbeatAt: new Date().toISOString()
  });
}

// ============================================
// MONITOR RENDER
// ============================================

async function monitorRenderLocked(jobId) {
  const job = await jobQueue.getJob(jobId);

  if (!job) {
    return {
      success: false,
      message: 'Generation job not found.'
    };
  }

  if (job.status === 'Completed') {
    return {
      success: true,
      completed: true,
      job
    };
  }

  if (
    job.status === 'Failed' ||
    job.status === 'Cancelled'
  ) {
    return {
      success: false,
      terminal: true,
      status: job.status,
      error: job.error || null
    };
  }

  const taskId = getJobTaskId(job);

  if (!taskId) {
    return {
      success: false,
      message: 'Render job has no provider task ID.'
    };
  }

  let renderStatus;

  try {
    renderStatus = await getRenderStatus(taskId);
  } catch (error) {
    return {
      success: false,
      pending: true,
      message: getErrorMessage(error)
    };
  }

  const providerStatus = renderStatus.status;

  if (isActive(providerStatus)) {
    return jobQueue.updateJob(jobId, {
      status: 'Processing',
      progress: Math.max(
        Number(job.progress) || 0,
        Number(renderStatus.progress) || 0
      ),
      workerHeartbeatAt: new Date().toISOString()
    });
  }

  if (isFailed(providerStatus)) {
    const message =
      renderStatus.error ||
      `Render worker reported status: ${providerStatus}`;

    await markRenderFailed(jobId, message);

    return {
      success: false,
      failed: true,
      error: message
    };
  }

  if (!isCompleted(providerStatus)) {
    return {
      success: false,
      pending: true,
      message: `Render is not finished. Current status: ${providerStatus || 'Unknown'}`
    };
  }

  try {
    const completed = await completeRenderJob(
      job,
      taskId,
      renderStatus
    );

    return {
      success: true,
      completed: true,
      job: completed
    };
  } catch (error) {
    // Do not mark the job failed for a temporary storage,
    // Airtable, or asset-registration error. A later
    // monitor cycle can retry using the saved storage key.
    return {
      success: false,
      pending: true,
      message: getErrorMessage(error)
    };
  }
}

// ============================================
// PUBLIC MONITOR WITH DISTRIBUTED LOCK
// ============================================

async function monitorRender(jobId) {
  if (
    typeof jobId !== 'string' ||
    !jobId.trim()
  ) {
    throw new Error(
      'A generation job ID is required.'
    );
  }

  return withLock(
    `render-${jobId}`,
    async () => monitorRenderLocked(jobId)
  );
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  monitorRender,
  monitorRenderLocked,
  saveRenderedVideo,
  registerGeneratedAsset,
  completeRenderJob
};
