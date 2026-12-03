
'use strict';

const jobQueue = require('../services/jobQueue');

const {
  processVideoJob
} = require('../services/videoGeneration');

const {
  createRenderJob
} = require('../services/videoRendering');

const MAX_WORKER_ATTEMPTS = 3;

// ============================================
// HELPERS
// ============================================

function getInputPayload(job) {
  const payload = job.inputPayload;

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Job inputPayload must be a valid object.');
  }

  return payload;
}

function getJobError(error) {
  if (error && typeof error.message === 'string') {
    return error.message;
  }

  return 'An unexpected error occurred while processing this job.';
}

async function markJobFailed(jobId, error) {
  const message = getJobError(error);

  try {
    await jobQueue.updateJob(jobId, {
      status: 'Failed',
      error: message,
      completedAt: new Date().toISOString(),
      workerHeartbeatAt: new Date().toISOString()
    });
  } catch (updateError) {
    console.error(
      '[JobWorker] Could not mark job as failed:',
      updateError.message
    );
  }

  return {
    success: false,
    status: 'Failed',
    jobId,
    error: message
  };
}

// ============================================
// VIDEO JOB
// ============================================

async function processVideoQueueJob(job) {
  if (!job.id) {
    throw new Error('Video job ID is missing.');
  }

  const result = await processVideoJob(job.id);

  if (!result || result.success === false) {
    throw new Error(
      result?.error ||
      result?.message ||
      'Video generation could not be submitted.'
    );
  }

  // Video generation is asynchronous.
  // videoStatusMonitor.js will monitor the provider task.

  return {
    success: true,
    pending: true,
    jobId: job.id,
    jobType: 'video',
    provider: result.provider || job.provider || null,
    providerTaskId: result.providerTaskId || null,
    status: 'Processing'
  };
}

// ============================================
// FINAL RENDER JOB
// ============================================

async function processRenderQueueJob(job) {
  const payload = getInputPayload(job);

  const renderPayload = {
    ...payload,

    userId: job.userId || payload.userId,
    projectId: job.projectId || payload.projectId
  };

  const result = await createRenderJob(renderPayload);

  if (!result || !result.taskId) {
    throw new Error(
      'Render worker did not return a valid task ID.'
    );
  }

  await jobQueue.updateJob(job.id, {
    status: 'Processing',
    provider: result.provider || 'render-worker',
    providerTaskId: result.taskId,
    progress: 5,
    error: null,
    workerHeartbeatAt: new Date().toISOString(),
    outputPayload: {
      taskId: result.taskId,
      provider: result.provider || 'render-worker',
      totalDuration: result.totalDuration,
      format: result.format,
      aspectRatio: result.aspectRatio
    }
  });

  // The render is not complete here.
  // renderStatusMonitor.js will monitor and save the final MP4.

  return {
    success: true,
    pending: true,
    jobId: job.id,
    jobType: 'render',
    provider: result.provider || 'render-worker',
    providerTaskId: result.taskId,
    status: 'Processing'
  };
}

// ============================================
// JOB DISPATCHER
// ============================================

async function dispatchJob(job) {
  if (!job || !job.id) {
    throw new Error('A valid queued job is required.');
  }

  switch (job.jobType) {
    case 'video':
      return processVideoQueueJob(job);

    case 'render':
      return processRenderQueueJob(job);

    case 'voice':
      throw new Error(
        'Voice queue processing is not enabled yet. ' +
        'The voice processor and voice generation service currently ' +
        'use different audio result formats.'
      );

    case 'lipsync':
      throw new Error(
        'Lip-sync queue processing is not enabled yet. ' +
        'The source video and audio retrieval flow must be connected first.'
      );

    case 'script':
      throw new Error(
        'Script queue processing is not enabled yet. ' +
        'Script generation currently runs through the video planning service.'
      );

    default:
      throw new Error(
        `Unsupported job type: ${job.jobType || 'unknown'}`
      );
  }
}

// ============================================
// PROCESS NEXT QUEUED JOB
// ============================================

async function processNextJob() {
  let job = null;

  try {
    const queuedJobs = await jobQueue.getQueuedJobs(1);

    if (!Array.isArray(queuedJobs) || queuedJobs.length === 0) {
      return {
        success: true,
        skipped: true,
        reason: 'NO_QUEUED_JOBS'
      };
    }

    job = queuedJobs[0];

    if (!job || !job.id) {
      throw new Error('The queue returned an invalid job.');
    }

    if (Number(job.workerAttempts || 0) >= MAX_WORKER_ATTEMPTS) {
      await jobQueue.updateJob(job.id, {
        status: 'Failed',
        error: 'Maximum worker attempts exceeded.',
        completedAt: new Date().toISOString()
      });

      return {
        success: false,
        jobId: job.id,
        status: 'Failed',
        error: 'Maximum worker attempts exceeded.'
      };
    }

    // Atomically transition the queued job to Processing
    // using the queue service's existing attempt mechanism.
    await jobQueue.incrementAttempt(job.id);

    await jobQueue.updateJob(job.id, {
      workerHeartbeatAt: new Date().toISOString()
    });

    // Dispatch the job after it has been claimed.
    const result = await dispatchJob(job);

    return result;

  } catch (error) {
    console.error(
      '[JobWorker] Job processing failed:',
      error.message
    );

    if (job && job.id) {
      return markJobFailed(job.id, error);
    }

    return {
      success: false,
      error: getJobError(error)
    };
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  processNextJob,
  dispatchJob,
  processVideoQueueJob,
  processRenderQueueJob,
  markJobFailed
};
