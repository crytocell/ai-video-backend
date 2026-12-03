
'use strict';

const jobQueue = require('../services/jobQueue');
const mediaService = require('../services/mediaService');
const assetService = require('../services/assetService');
const lipSync = require('../services/lipSync');
const videoRendering = require('../services/videoRendering');

const {
  processVideoJob
} = require('../services/videoGeneration');

const {
  processVoiceJob
} = require('./voiceJobProcessor');

const {
  withLock
} = require('../services/workerLock');

function parsePayload(value) {
  if (!value) return {};

  if (typeof value === 'object') {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

function getTaskId(result) {
  return (
    result?.providerTaskId ||
    result?.taskId ||
    result?.task_id ||
    result?.id ||
    null
  );
}

function isPending(result) {
  if (!result) return false;

  const status = String(
    result.status || ''
  ).toLowerCase();

  return (
    result.pending === true ||
    result.asynchronous === true ||
    Boolean(getTaskId(result)) ||
    [
      'queued',
      'processing',
      'pending',
      'running',
      'submitted'
    ].includes(status)
  );
}

async function processLipSync(job, payload) {
  const {
    videoStorageKey,
    audioStorageKey,
    characterId,
    enhanceFace
  } = payload;

  if (!videoStorageKey || !audioStorageKey) {
    throw new Error(
      'Video and audio storage keys are required for lip-sync.'
    );
  }

  const video = await mediaService.retrieveMedia({
    userId: job.userId,
    key: videoStorageKey
  });

  const audio = await mediaService.retrieveMedia({
    userId: job.userId,
    key: audioStorageKey
  });

  if (!video?.buffer) {
    throw new Error(
      'Source video could not be retrieved.'
    );
  }

  if (!audio?.buffer) {
    throw new Error(
      'Source audio could not be retrieved.'
    );
  }

  const result = await lipSync.synchronizeDialogue({
    video: {
      buffer: video.buffer,
      contentType: video.contentType
    },
    audio: {
      buffer: audio.buffer,
      contentType: audio.contentType
    },
    characterId: characterId || null,
    enhanceFace: enhanceFace === true
  });

  if (
    !result ||
    !Buffer.isBuffer(result.video) ||
    result.video.length === 0
  ) {
    throw new Error(
      'Lip-sync provider returned invalid video data.'
    );
  }

  const contentType =
    result.contentType || 'video/mp4';

  const saved = await mediaService.saveMedia({
    userId: job.userId,
    category: 'videos',
    fileName: `lipsync-${job.id}.mp4`,
    contentType,
    buffer: result.video
  });

  const asset = await assetService.createGeneratedAsset({
    name: `Lip-sync ${job.id}`,
    userId: job.userId,
    projectId: job.projectId,
    jobId: job.id,
    sceneId: job.sceneId,
    characterId: characterId || null,
    type: 'video',
    storageKey: saved.key,
    contentType: saved.contentType || contentType,
    fileSize: saved.size,
    provider: result.provider || 'lipsync-worker'
  });

  return {
    success: true,
    type: 'lipsync',
    storageKey: saved.key,
    assetId: asset.id,
    contentType: saved.contentType || contentType,
    fileSize: saved.size
  };
}

async function processRender(job, payload) {
  const result = await videoRendering.createRenderJob({
    ...payload,
    userId: job.userId,
    projectId: job.projectId,
    jobId: job.id
  });

  const taskId = getTaskId(result);

  if (!taskId) {
    throw new Error(
      'Render worker did not return a valid task ID.'
    );
  }

  return {
    ...result,
    pending: true,
    providerTaskId: String(taskId)
  };
}

async function dispatchJob(job) {
  const payload = parsePayload(job.inputPayload);

  switch (job.jobType) {
    case 'video':
      return processVideoJob(job.id);

    case 'voice':
      return processVoiceJob({
        userId: job.userId,
        jobId: job.id,
        projectId: job.projectId,
        sceneId: job.sceneId,
        inputPayload: payload
      });

    case 'lipsync':
      return processLipSync(job, payload);

    case 'render':
      return processRender(job, payload);

    default:
      throw new Error(
        `Unsupported worker job type: ${job.jobType}`
      );
  }
}

async function handleJobFailure(job, error) {
  const message =
    error?.message || 'Job processing failed.';

  let latestJob = job;

  try {
    latestJob = await jobQueue.getJob(job.id);
  } catch (reloadError) {
    // Keep the original job data if Airtable is unavailable.
  }

  if (
    latestJob &&
    latestJob.providerTaskId &&
    latestJob.status !== 'Completed' &&
    latestJob.status !== 'Cancelled'
  ) {
    await jobQueue.updateJob(job.id, {
      status: 'Processing',
      error: message,
      workerHeartbeatAt: new Date().toISOString()
    });

    return {
      success: false,
      pending: true,
      message,
      providerTaskId: latestJob.providerTaskId
    };
  }

  await jobQueue.updateJob(job.id, {
    status: 'Failed',
    error: message
  });

  return {
    success: false,
    pending: false,
    message
  };
}

async function processJob(jobId) {
  if (!jobId) {
    throw new Error('Job ID is required.');
  }

  return withLock(`job-${jobId}`, async () => {
    let job = await jobQueue.getJob(jobId);

    if (!job) {
      throw new Error('Job not found.');
    }

    if (
      job.status === 'Completed' ||
      job.status === 'Failed' ||
      job.status === 'Cancelled'
    ) {
      return {
        success: job.status === 'Completed',
        status: job.status,
        job
      };
    }

    if (job.status === 'Queued') {
      job = await jobQueue.incrementAttempt(jobId);
    }

    try {
      const result = await dispatchJob(job);

      if (isPending(result)) {
        const taskId = getTaskId(result);

        await jobQueue.updateJob(job.id, {
          status: 'Processing',
          providerTaskId: taskId || job.providerTaskId,
          provider: result.provider || job.provider,
          progress: Math.max(
            Number(job.progress) || 0,
            Number(result.progress) || 1
          ),
          outputPayload: result.outputPayload || {},
          workerHeartbeatAt: new Date().toISOString(),
          error: null
        });

        return {
          success: true,
          pending: true,
          jobId: job.id,
          providerTaskId: taskId || job.providerTaskId,
          result
        };
      }

      await jobQueue.updateJob(job.id, {
        status: 'Completed',
        progress: 100,
        outputPayload: result || {},
        completedAt: new Date().toISOString(),
        workerHeartbeatAt: new Date().toISOString(),
        error: null
      });

      return {
        success: true,
        pending: false,
        jobId: job.id,
        result
      };
    } catch (error) {
      return handleJobFailure(job, error);
    }
  });
}

async function processNextJob() {
  const jobs = await jobQueue.getQueuedJobs(1);

  if (!jobs.length) {
    return {
      success: true,
      processed: false,
      message: 'No queued jobs.'
    };
  }

  const job = jobs[0];

  try {
    return await processJob(job.id);
  } catch (error) {
    return {
      success: false,
      processed: true,
      jobId: job.id,
      message: error.message
    };
  }
}

async function processQueue(limit = 5) {
  const results = [];

  const safeLimit = Math.max(
    1,
    Math.min(Number(limit) || 5, 20)
  );

  for (let index = 0; index < safeLimit; index += 1) {
    const result = await processNextJob();

    if (
      !result.processed &&
      result.message === 'No queued jobs.'
    ) {
      break;
    }

    results.push(result);
  }

  return {
    success: true,
    processed: results.length,
    results
  };
}

module.exports = {
  processJob,
  processNextJob,
  processQueue,
  processLipSync,
  processRender,
  handleJobFailure,
  dispatchJob,
  isPending,
  getTaskId
};
