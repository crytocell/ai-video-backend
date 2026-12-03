
'use strict';

const jobQueue = require('../services/jobQueue');
const mediaService = require('../services/mediaService');
const assetService = require('../services/assetService');

const {
  getRenderStatus,
  downloadRenderOutput
} = require('../services/videoRendering');

const {
  withLock
} = require('../services/workerLock');

function normalizeStatus(value) {
  const status = String(value || '').toLowerCase();

  if (
    ['completed', 'complete', 'succeeded', 'success', 'finished']
      .includes(status)
  ) {
    return 'Completed';
  }

  if (
    ['failed', 'error', 'cancelled', 'canceled']
      .includes(status)
  ) {
    return 'Failed';
  }

  return 'Processing';
}

function getOutputUrl(status = {}) {
  return (
    status.outputUrl ||
    status.videoUrl ||
    status.downloadUrl ||
    status.url ||
    (typeof status.output === 'string' ? status.output : null)
  );
}

function getTaskId(job) {
  return (
    job.providerTaskId ||
    job.taskId ||
    null
  );
}

async function getSavedRender(job) {
  if (!job.storageKey) {
    return null;
  }

  return mediaService.retrieveMedia({
    userId: job.userId,
    key: job.storageKey
  });
}

async function saveCompletedRender(job, status = {}) {
  if (!job || !job.id || !job.userId) {
    throw new Error('A valid render job is required.');
  }

  const assetName = `Rendered video ${job.id}`;

  // Recovery path: reuse the file if an earlier attempt
  // saved it but failed before completing asset registration.
  let saved = await getSavedRender(job);

  if (!saved || !saved.buffer) {
    const outputUrl = getOutputUrl(status);

    if (!outputUrl) {
      throw new Error(
        'Completed render did not provide an output URL.'
      );
    }

    const downloaded = await downloadRenderOutput(outputUrl);

    const buffer = Buffer.isBuffer(downloaded)
      ? downloaded
      : downloaded?.buffer;

    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new Error(
        'Render worker returned invalid video data.'
      );
    }

    const contentType =
      downloaded.contentType ||
      status.contentType ||
      'video/mp4';

    saved = await mediaService.saveMedia({
      userId: job.userId,
      category: 'exports',
      fileName: `flow-render-${job.id}.mp4`,
      contentType,
      buffer
    });

    // Persist the storage key immediately so a later retry
    // can recover the already-saved file.
    await jobQueue.updateJob(job.id, {
      storageKey: saved.key,
      workerHeartbeatAt: new Date().toISOString()
    });

    job.storageKey = saved.key;
  }

  // Reuse the asset if registration succeeded in an earlier
  // attempt but the final job update did not.
  let asset = await assetService.findGeneratedAsset({
    jobId: job.id,
    type: 'video',
    name: assetName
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
      provider: job.provider || 'render-worker'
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

async function monitorRender(job) {
  if (!job || !job.id) {
    throw new Error('A valid render job is required.');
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
      'Render job has no provider task ID.'
    );
  }

  const result = await getRenderStatus(taskId);

  if (!result || typeof result !== 'object') {
    throw new Error(
      'Render provider returned an invalid status response.'
    );
  }

  const status = normalizeStatus(
    result.status || result.state
  );

  if (status === 'Failed') {
    const message =
      result.error ||
      result.message ||
      'Render generation failed.';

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
    return saveCompletedRender(job, result);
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

async function monitorRenderLocked(job) {
  if (!job || !job.id) {
    throw new Error('A valid render job is required.');
  }

  return withLock(
    `render-monitor-${job.id}`,
    async () => monitorRender(job)
  );
}

module.exports = {
  normalizeStatus,
  getOutputUrl,
  getSavedRender,
  saveCompletedRender,
  monitorRender,
  monitorRenderLocked
};
