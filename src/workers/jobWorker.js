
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
// PAYLOAD HELPERS
// ============================================

function parsePayload(payload) {
  if (!payload) return {};

  if (typeof payload === 'object') {
    return payload;
  }

  try {
    return JSON.parse(payload);
  } catch {
    throw new Error('Invalid job payload JSON.');
  }
}

function getJobPayload(job) {
  return parsePayload(
    job.inputPayload ||
    job.payload ||
    job.InputPayload
  );
}

function normalizeJobType(type) {
  return String(type || '').toLowerCase().trim();
}

function isTerminalStatus(status) {
  return [
    'Completed',
    'Failed',
    'Cancelled'
  ].includes(status);
}

function isPendingResult(result) {
  return Boolean(
    result?.pending === true ||
    result?.status === 'queued' ||
    result?.status === 'Processing' ||
    result?.status === 'processing'
  );
}

// ============================================
// VIDEO GENERATION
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

  // Provider acceptance is not video completion.
  if (result.pending === true) {
    return {
      ...result,
      pending: true
    };
  }

  return result;
}

// ============================================
// VOICE GENERATION
// ============================================

async function processVoice(job, payload) {
  const result = await processVoiceJob({
    userId: job.userId,
    inputPayload: payload
  });

  if (!result || result.success === false) {
    throw new Error(
      result?.error ||
      'Voice generation failed.'
    );
  }

  return result;
}

// ============================================
// LIP-SYNC PROCESSING
// ============================================

async function processLipSync(job, payload) {
  // Support the existing synchronous processor if
  // the service provides it.
  if (typeof lipSync.synchronizeDialogue === 'function') {
    return processLipSyncSynchronously(job, payload);
  }

  // The current lipSync.js provider adapter supports
  // asynchronous submission using media URLs.
  if (typeof lipSync.submitLipSync === 'function') {
    return processLipSyncAsynchronously(job, payload);
  }

  throw new Error(
    'Lip-sync service does not expose a supported processing method.'
  );
}

async function processLipSyncSynchronously(job, payload) {
  const {
    audioStorageKey,
    videoStorageKey,
    characterId,
    enhanceFace
  } = payload;

  if (!audioStorageKey || !videoStorageKey) {
    throw new Error(
      'Audio and video storage keys are required.'
    );
  }

  const audio = await mediaService.retrieveMedia({
    userId: job.userId,
    key: audioStorageKey
  });

  const video = await mediaService.retrieveMedia({
    userId: job.userId,
    key: videoStorageKey
  });

  if (!audio?.buffer || !video?.buffer) {
    throw new Error(
      'Unable to retrieve the audio or video files.'
    );
  }

  const result = await lipSync.synchronizeDialogue({
    audio: {
      buffer: audio.buffer,
      contentType:
        audio.metadata?.contentType || 'audio/wav'
    },
    video: {
      buffer: video.buffer,
      contentType:
        video.metadata?.contentType || 'video/mp4'
    },
    characterId,
    enhanceFace: Boolean(enhanceFace)
  });

  if (
    !result?.success ||
    !Buffer.isBuffer(result.video)
  ) {
    throw new Error(
      result?.error || 'Lip-sync processing failed.'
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

  if (!saved?.success || !saved.key) {
    throw new Error(
      'Unable to save the lip-sync output.'
    );
  }

  return {
    success: true,
    provider: result.provider || null,
    storageKey: saved.key,
    contentType: saved.contentType || 'video/mp4',
    fileSize: saved.size || result.video.length
  };
}

async function processLipSyncAsynchronously(job, payload) {
  const {
    audioUrl,
    videoUrl,
    characterId,
    characterImageUrl,
    dialogue,
    settings
  } = payload;

  if (!audioUrl || !videoUrl || !characterId) {
    throw new Error(
      'Asynchronous lip-sync requires audioUrl, videoUrl and characterId. Storage keys alone are not sufficient for this provider.'
    );
  }

  const result = await lipSync.submitLipSync({
    audioUrl,
    videoUrl,
    characterId,
    characterImageUrl,
    dialogue,
    settings
  });

  if (!result?.success || !result.taskId) {
    throw new Error(
      result?.error ||
      'Unable to submit lip-sync job.'
    );
  }

  await jobQueue.updateJob(job.id, {
    status: 'Processing',
    progress: 5,
    provider: result.provider || 'lip-sync-worker',
    providerTaskId: result.taskId
  });

  return {
    success: true,
    pending: true,
    taskId: result.taskId,
    provider: result.provider || 'lip-sync-worker',
    status: result.status || 'queued'
  };
}

// ============================================
// FINAL VIDEO RENDERING
// ============================================

async function processRender(job, payload) {
  const result = await videoRendering.createRenderJob({
    ...payload,
    userId: job.userId,
    projectId: job.projectId
  });

  if (
    !result?.success ||
    !(result.taskId || result.providerTaskId)
  ) {
    throw new Error(
      result?.error ||
      'Unable to start video rendering.'
    );
  }

  const taskId = result.taskId || result.providerTaskId;

  await jobQueue.updateJob(job.id, {
    status: 'Processing',
    progress: 5,
    provider: result.provider || null,
    providerTaskId: taskId
  });

  return {
    success: true,
    pending: true,
    taskId,
    status: result.status || 'Processing'
  };
}

// ============================================
// JOB DISPATCHER
// ============================================

async function dispatchJob(job) {
  const payload = getJobPayload(job);
  const type = normalizeJobType(job.jobType);

  switch (type) {
    case 'video':
      return processVideo(job);

    case 'voice':
      return processVoice(job, payload);

    case 'lipsync':
    case 'lip-sync':
      return processLipSync(job, payload);

    case 'render':
      return processRender(job, payload);

    case 'script':
      throw new Error(
        'Script generation worker is not connected yet.'
      );

    default:
      throw new Error(
        `Unsupported job type: ${type}`
      );
  }
}

// ============================================
// FAILURE AND RETRY HANDLING
// ============================================

async function handleJobFailure(jobId, error) {
  const message =
    error?.message || 'Job processing failed.';

  try {
    let latestJob = await jobQueue.getJob(jobId);

    if (!latestJob) {
      throw new Error(
        'Job not found during failure handling.'
      );
    }

    if (
      latestJob.status === 'Completed' ||
      latestJob.status === 'Cancelled'
    ) {
      return {
        success: false,
        retried: false,
        message: 'Job already reached a terminal state.'
      };
    }

    const existingTaskId =
      latestJob.providerTaskId ||
      latestJob.ProviderTaskId;

    // Never automatically resubmit a job when an
    // external provider task may already be running.
    if (existingTaskId) {
      await jobQueue.updateJob(jobId, {
        error: message
      });

      return {
        success: false,
        retried: false,
        externalTaskExists: true,
        message
      };
    }

    await jobQueue.updateJob(jobId, {
      status: 'Failed',
      error: message
    });

    latestJob = await jobQueue.getJob(jobId);

    const attempts = Number(
      latestJob?.attempts ??
      latestJob?.workerAttempts ??
      latestJob?.WorkerAttempts ??
      0
    );

    if (
      attempts < MAX_ATTEMPTS &&
      latestJob?.status === 'Failed'
    ) {
      await jobQueue.retryJob(jobId);

      return {
        success: false,
        retried: true,
        attempts,
        message
      };
    }

    return {
      success: false,
      retried: false,
      attempts,
      message
    };

  } catch (handlingError) {
    console.error(
      `[JobWorker] Failure handling failed for ${jobId}:`,
      handlingError
    );

    return {
      success: false,
      retried: false,
      error: handlingError.message
    };
  }
}

// ============================================
// PROCESS JOB
// ============================================

async function processJobLocked(jobId) {
  const job = await jobQueue.getJob(jobId);

  if (!job) {
    return {
      success: false,
      processed: false,
      message: 'Job not found.'
    };
  }

  if (isTerminalStatus(job.status)) {
    return {
      success: true,
      processed: false,
      message: `Job is already ${job.status}.`
    };
  }

  if (job.status !== 'Queued') {
    return {
      success: true,
      processed: false,
      message: `Job is currently ${job.status}.`
    };
  }

  try {
    await jobQueue.incrementAttempt(jobId);

    const result = await dispatchJob(job);

    // Video, lip-sync and render jobs can be
    // accepted by an external provider and continue
    // running after this worker returns.
    if (isPendingResult(result)) {
      return {
        success: true,
        processed: true,
        pending: true,
        jobId,
        jobType: job.jobType,
        result
      };
    }

    const latestJob = await jobQueue.getJob(jobId);

    if (
      latestJob &&
      !isTerminalStatus(latestJob.status)
    ) {
      await jobQueue.updateJob(jobId, {
        status: 'Completed',
        progress: 100,
        output: result
      });
    }

    return {
      success: true,
      processed: true,
      jobId,
      jobType: job.jobType,
      result
    };

  } catch (error) {
    console.error(
      `[JobWorker] Job ${jobId} failed:`,
      error
    );

    const failure = await handleJobFailure(
      jobId,
      error
    );

    return {
      success: false,
      processed: true,
      jobId,
      error: error.message,
      retried: failure.retried
    };
  }
}

// ============================================
// LOCKED JOB ENTRY POINT
// ============================================

async function processJob(jobId) {
  if (!jobId) {
    throw new Error('Job ID is required.');
  }

  const lockResult = await withLock(
    `job-${jobId}`,
    async ({ isLockLost }) => {
      const result = await processJobLocked(jobId);

      if (
        typeof isLockLost === 'function' &&
        isLockLost()
      ) {
        console.error(
          `[JobWorker] Lock lost while processing ${jobId}.`
        );
      }

      return result;
    }
  );

  if (!lockResult?.acquired) {
    return {
      success: true,
      processed: false,
      jobId,
      message: 'Another worker owns this job lock.'
    };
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

// ============================================
// EXPORTS
// ============================================

module.exports = {
  processJob,
  processNextJob,
  processLipSync,
  processRender,
  handleJobFailure
};
