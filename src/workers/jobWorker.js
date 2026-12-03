
'use strict';

const jobQueue = require('../services/jobQueue');
const mediaService = require('../services/mediaService');
const lipSync = require('../services/lipSync');
const videoRendering = require('../services/videoRendering');

const { processVideoJob } = require('../services/videoGeneration');
const { processVoiceJob } = require('./voiceJobProcessor');
const { withLock } = require('../services/workerLock');

const MAX_ATTEMPTS = 3;

function getPayload(job) {
  return job.payload || {};
}

function isPending(result) {
  if (!result) return false;

  return (
    result.pending === true ||
    result.asynchronous === true ||
    ['Queued', 'Processing', 'Pending', 'Running'].includes(
      result.status
    )
  );
}

async function processVideo(job) {
  return processVideoJob(job.id);
}

async function processVoice(job) {
  return processVoiceJob({
    userId: job.userId,
    inputPayload: getPayload(job)
  });
}

async function processLipSync(job) {
  const payload = getPayload(job);

  const videoKey = payload.videoKey || payload.videoStorageKey;
  const audioKey = payload.audioKey || payload.audioStorageKey;

  if (!videoKey || !audioKey) {
    throw new Error('Lip-sync requires videoKey and audioKey.');
  }

  const [videoAsset, audioAsset] = await Promise.all([
    mediaService.retrieveMedia({
      userId: job.userId,
      key: videoKey
    }),
    mediaService.retrieveMedia({
      userId: job.userId,
      key: audioKey
    })
  ]);

  if (!videoAsset || !videoAsset.buffer) {
    throw new Error('Source video could not be retrieved.');
  }

  if (!audioAsset || !audioAsset.buffer) {
    throw new Error('Dialogue audio could not be retrieved.');
  }

  const result = await lipSync.synchronizeDialogue({
    video: {
      buffer: videoAsset.buffer,
      contentType: videoAsset.metadata?.contentType || 'video/mp4'
    },
    audio: {
      buffer: audioAsset.buffer,
      contentType: audioAsset.metadata?.contentType || 'audio/wav'
    },
    characterId: payload.characterId,
    enhanceFace: Boolean(payload.enhanceFace)
  });

  if (!result || !Buffer.isBuffer(result.video)) {
    throw new Error('Lip-sync provider returned no video.');
  }

  const saved = await mediaService.saveMedia({
    userId: job.userId,
    projectId: job.projectId,
    category: 'videos',
    fileName: `lipsync-${job.id}.mp4`,
    contentType: result.contentType || 'video/mp4',
    buffer: result.video
  });

  return {
    success: true,
    provider: result.provider,
    storageKey: saved.key,
    contentType: saved.contentType
  };
}

async function processRender(job) {
  const result = await videoRendering.createRenderJob({
    ...getPayload(job),
    userId: job.userId,
    projectId: job.projectId
  });

  if (!result || !result.taskId) {
    throw new Error('Render provider did not return a task ID.');
  }

  return {
    success: true,
    pending: true,
    status: 'Processing',
    provider: result.provider,
    providerTaskId: result.providerTaskId || result.taskId,
    output: result
  };
}

async function dispatchJob(job) {
  switch (job.jobType) {
    case 'video':
      return processVideo(job);

    case 'voice':
      return processVoice(job);

    case 'lipsync':
      return processLipSync(job);

    case 'render':
      return processRender(job);

    default:
      throw new Error(`Unsupported job type: ${job.jobType}`);
  }
}

async function handleJobFailure(job, error) {
  const message = error?.message || 'Job processing failed.';

  // Never automatically resubmit an external task
  // that may already have been accepted.
  if (job.providerTaskId) {
    await jobQueue.updateJob(job.id, {
      status: 'Processing',
      error: message
    });

    return {
      success: false,
      pending: true,
      message
    };
  }

  await jobQueue.updateJob(job.id, {
    status: 'Failed',
    error: message
  });

  return {
    success: false,
    status: 'Failed',
    message,
    attemptsRemaining: Math.max(0, MAX_ATTEMPTS - job.attempts)
  };
}

async function processJobLocked(jobId, isLockLost) {
  let job = await jobQueue.getJob(jobId);

  if (!job) {
    throw new Error('Job not found.');
  }

  if (job.status !== 'Queued') {
    return {
      success: false,
      message: `Job is ${job.status}, not Queued.`
    };
  }

  try {
    job = await jobQueue.incrementAttempt(jobId);

    if (isLockLost()) {
      throw new Error('Worker lock was lost.');
    }

    const result = await dispatchJob(job);

    if (isLockLost()) {
      throw new Error('Worker lock was lost during processing.');
    }

    if (isPending(result)) {
      await jobQueue.updateJob(jobId, {
        status: 'Processing',
        provider: result.provider || job.provider,
        providerTaskId: result.providerTaskId || null,
        progress: result.progress || 0,
        output: result.output || null,
        error: null
      });

      return {
        success: true,
        pending: true,
        jobId,
        result
      };
    }

    await jobQueue.updateJob(jobId, {
      status: 'Completed',
      progress: 100,
      storageKey: result?.storageKey || null,
      output: result || null,
      error: null
    });

    return {
      success: true,
      status: 'Completed',
      jobId,
      result
    };
  } catch (error) {
    const latestJob = await jobQueue.getJob(jobId);

    if (!latestJob) throw error;

    const failure = await handleJobFailure(latestJob, error);

    return {
      ...failure,
      jobId
    };
  }
}

async function processJob(jobId) {
  const locked = await withLock(
    `job-${jobId}`,
    async ({ isLockLost }) => {
      return processJobLocked(jobId, isLockLost);
    }
  );

  if (!locked.acquired) {
    return {
      success: false,
      skipped: true,
      reason: locked.reason
    };
  }

  return locked.result;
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

  return processJob(jobs[0].id);
}

async function processQueue(limit = 5) {
  const results = [];

  for (let i = 0; i < limit; i++) {
    const result = await processNextJob();

    if (!result.processed && result.message === 'No queued jobs.') {
      break;
    }

    results.push(result);

    if (result.skipped) break;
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
  handleJobFailure
};
