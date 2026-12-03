
'use strict';

const jobQueue = require('../services/jobQueue');
const mediaService = require('../services/mediaService');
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

const MAX_ATTEMPTS = 3;

// ============================================
// HELPERS
// ============================================

function parsePayload(payload) {
  if (!payload) return {};

  if (typeof payload === 'object') {
    return payload;
  }

  if (typeof payload === 'string') {
    try {
      return JSON.parse(payload);
    } catch {
      throw new Error('Job payload contains invalid JSON.');
    }
  }

  throw new Error('Invalid job payload.');
}

function getJobPayload(job) {
  return parsePayload(
    job.payload ||
    job.inputPayload ||
    job.InputPayload
  );
}

function normalizeJobType(type) {
  return String(type || '')
    .toLowerCase()
    .replace(/[_\s]/g, '-');
}

function isPendingResult(result) {
  if (!result) return false;

  if (
    result.pending === true ||
    result.asynchronous === true
  ) {
    return true;
  }

  const status = String(result.status || '').toLowerCase();

  return [
    'queued',
    'pending',
    'processing',
    'running'
  ].includes(status);
}

function isTerminalStatus(status) {
  return [
    'completed',
    'failed',
    'cancelled',
    'canceled'
  ].includes(String(status || '').toLowerCase());
}

function getProviderTaskId(result) {
  return (
    result?.providerTaskId ||
    result?.taskId ||
    result?.output?.providerTaskId ||
    null
  );
}

// ============================================
// VIDEO JOB
// ============================================

async function processVideo(job) {
  const result = await processVideoJob(job.id);

  if (!result || result.success === false) {
    throw new Error(
      result?.error ||
      result?.message ||
      'Video generation failed.'
    );
  }

  return result;
}

// ============================================
// VOICE JOB
// ============================================

async function processVoice(job, payload) {
  const result = await processVoiceJob({
    userId: job.userId,
    inputPayload: payload
  });

  if (!result || result.success === false) {
    throw new Error(
      result?.error ||
      result?.message ||
      'Voice generation failed.'
    );
  }

  return result;
}

// ============================================
// LIP-SYNC JOB
// ============================================

async function processLipSync(job, payload) {
  const videoKey =
    payload.videoStorageKey ||
    payload.videoKey;

  const audioKey =
    payload.audioStorageKey ||
    payload.audioKey;

  if (!videoKey || !audioKey) {
    throw new Error(
      'Lip-sync requires video and audio storage keys.'
    );
  }

  const [videoResult, audioResult] = await Promise.all([
    mediaService.retrieveMedia({
      userId: job.userId,
      key: videoKey
    }),

    mediaService.retrieveMedia({
      userId: job.userId,
      key: audioKey
    })
  ]);

  if (!Buffer.isBuffer(videoResult.buffer)) {
    throw new Error('Lip-sync video file is invalid.');
  }

  if (!Buffer.isBuffer(audioResult.buffer)) {
    throw new Error('Lip-sync audio file is invalid.');
  }

  if (typeof lipSync.synchronizeDialogue !== 'function') {
    throw new Error(
      'Lip-sync synchronizeDialogue provider is not configured.'
    );
  }

  const result = await lipSync.synchronizeDialogue({
    video: videoResult.buffer,
    audio: audioResult.buffer,

    characterId: payload.characterId || null,
    enhanceFace: payload.enhanceFace === true,

    videoContentType:
      videoResult.metadata.contentType || 'video/mp4',

    audioContentType:
      audioResult.metadata.contentType || 'audio/wav'
  });

  if (!result || result.success === false) {
    throw new Error(
      result?.error ||
      result?.message ||
      'Lip-sync processing failed.'
    );
  }

  // Asynchronous providers are monitored separately.
  if (isPendingResult(result)) {
    return result;
  }

  if (!Buffer.isBuffer(result.video)) {
    throw new Error(
      'Lip-sync processor did not return a video buffer.'
    );
  }

  const saved = await mediaService.saveMedia({
    userId: job.userId,
    projectId: job.projectId,
    category: 'videos',
    fileName: `lipsync-${job.id}.mp4`,
    contentType: result.contentType || 'video/mp4',
    buffer: result.video
  });

  if (!saved || !saved.success || !saved.key) {
    throw new Error('Unable to save lip-sync video.');
  }

  return {
    success: true,
    storageKey: saved.key,
    contentType: saved.contentType,
    fileSize: saved.size,
    characterId: payload.characterId || null
  };
}

// ============================================
// RENDER JOB
// ============================================

async function processRender(job, payload) {
  const result = await videoRendering.createRenderJob({
    ...payload,
    userId: job.userId,
    projectId: job.projectId
  });

  if (!result || result.success === false) {
    throw new Error(
      result?.error ||
      result?.message ||
      'Unable to submit video render.'
    );
  }

  const providerTaskId = getProviderTaskId(result);

  if (!providerTaskId) {
    throw new Error(
      'Render provider did not return a task ID.'
    );
  }

  // The monitor completes this job after downloading and saving
  // the finished MP4. Do not mark it Completed here.
  return {
    success: true,
    pending: true,
    asynchronous: true,
    status: 'Processing',
    provider: result.provider || 'render-worker',
    providerTaskId: String(providerTaskId),
    output: result
  };
}

// ============================================
// JOB DISPATCHER
// ============================================

async function dispatchJob(job, payload) {
  const type = normalizeJobType(job.jobType);

  switch (type) {
    case 'video':
    case 'video-generation':
      return processVideo(job);

    case 'voice':
    case 'voice-generation':
      return processVoice(job, payload);

    case 'lip-sync':
    case 'lipsync':
      return processLipSync(job, payload);

    case 'render':
    case 'video-render':
      return processRender(job, payload);

    default:
      throw new Error(
        `Unsupported job type: ${job.jobType || 'unknown'}`
      );
  }
}

// ============================================
// FAILURE HANDLER
// ============================================

async function handleJobFailure(job, error) {
  const message =
    error?.message || 'Job processing failed.';

  console.error(
    `[JobWorker] Job ${job.id} failed:`,
    message
  );

  // Do not automatically resubmit a provider task that may
  // already be running externally.
  if (job.providerTaskId) {
    await jobQueue.updateJob(job.id, {
      status: 'Processing',
      error: message
    });

    return {
      success: false,
      pending: true,
      jobId: job.id,
      message:
        'External task was submitted. The job remains available for monitoring.'
    };
  }

  await jobQueue.updateJob(job.id, {
    status: 'Failed',
    error: message
  });

  const attempts = Number(job.attempts) || 0;

  if (attempts < MAX_ATTEMPTS) {
    const retried = await jobQueue.retryJob(job.id);

    return {
      success: false,
      retried: Boolean(retried),
      jobId: job.id,
      error: message
    };
  }

  return {
    success: false,
    retried: false,
    jobId: job.id,
    error: message
  };
}

// ============================================
// PROCESS LOCKED JOB
// ============================================

async function processJobLocked(jobId, checkLock) {
  let job = await jobQueue.getJob(jobId);

  if (!job) {
    return {
      success: false,
      jobId,
      message: 'Job not found.'
    };
  }

  if (job.status !== 'Queued') {
    return {
      success: true,
      skipped: true,
      jobId,
      status: job.status
    };
  }

  if (checkLock()) {
    throw new Error('Job processing lock was lost.');
  }

  job = await jobQueue.incrementAttempt(jobId);

  if (!job) {
    throw new Error('Unable to claim job.');
  }

  try {
    const payload = getJobPayload(job);

    const result = await dispatchJob(job, payload);

    if (!result || result.success === false) {
      throw new Error(
        result?.error ||
        result?.message ||
        'Job processing failed.'
      );
    }

    if (checkLock()) {
      throw new Error('Job processing lock was lost.');
    }

    // Save the external render task information and leave it
    // Processing until renderStatusMonitor completes it.
    if (isPendingResult(result)) {
      const providerTaskId = getProviderTaskId(result);

      const update = {
        status: 'Processing',
        progress: Number(result.progress) || 5,
        output: result.output || result
      };

      if (result.provider) {
        update.provider = result.provider;
      }

      if (providerTaskId) {
        update.providerTaskId = String(providerTaskId);
      }

      await jobQueue.updateJob(jobId, update);

      return {
        success: true,
        pending: true,
        jobId,
        providerTaskId: providerTaskId || null,
        result
      };
    }

    // Synchronous jobs are completed only after their work
    // and output storage have finished successfully.
    const completed = await jobQueue.updateJob(jobId, {
      status: 'Completed',
      progress: 100,
      output: result,
      storageKey: result.storageKey || null,
      error: null
    });

    return {
      success: true,
      jobId,
      status: completed?.status || 'Completed',
      result
    };
  } catch (error) {
    return handleJobFailure(job, error);
  }
}

// ============================================
// PUBLIC JOB ENTRY POINT
// ============================================

async function processJob(jobId) {
  if (!jobId) {
    throw new Error('Job ID is required.');
  }

  const lockResult = await withLock(
    `job-${jobId}`,
    async ({ isLockLost }) => {
      return processJobLocked(jobId, isLockLost);
    }
  );

  if (!lockResult || !lockResult.acquired) {
    return {
      success: true,
      skipped: true,
      jobId,
      message: 'Another worker owns this job.'
    };
  }

  if (lockResult.lockLost) {
    throw new Error('Job processing lock was lost.');
  }

  return lockResult.result;
}

// ============================================
// PROCESS NEXT QUEUED JOB
// ============================================

async function processNextJob() {
  const jobs = await jobQueue.getQueuedJobs(1);

  if (!Array.isArray(jobs) || jobs.length === 0) {
    return {
      success: true,
      processed: false,
      message: 'No queued jobs.'
    };
  }

  return processJob(jobs[0].id);
}

// Compatibility alias for older scheduler code.
async function processQueue() {
  return processNextJob();
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  processJob,
  processNextJob,
  processQueue,
  processLipSync,
  processRender,
  handleJobFailure
};
