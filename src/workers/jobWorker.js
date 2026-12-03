
'use strict';

const jobQueue = require('../services/jobQueue');

const {
  processVideoJob
} = require('../services/videoGeneration');

const {
  processVoiceJob
} = require('./voiceJobProcessor');

const {
  processScriptJob
} = require('./scriptJobProcessor');

const {
  processLipSyncJob
} = require('./lipSyncJobProcessor');

const {
  createRenderJob
} = require('../services/videoRendering');

const MAX_WORKER_ATTEMPTS = 3;

const TERMINAL_STATUSES = [
  'Completed',
  'Failed',
  'Cancelled'
];

// ============================================
// JOB FAILURE HANDLING
// ============================================

async function handleJobFailure(job, error) {
  const message = error && error.message
    ? error.message
    : 'Job processing failed.';

  try {
    const latestJob = await jobQueue.getJob(job.id);

    if (!latestJob) {
      console.error(
        `Cannot handle failure for missing job ${job.id}.`
      );

      return;
    }

    // Never overwrite a job that has already finished.
    if (TERMINAL_STATUSES.includes(latestJob.status)) {
      return;
    }

    // Provider jobs may still be running remotely.
    // Keep them Processing so their monitor can finish them.
    if (latestJob.providerTaskId) {
      await jobQueue.updateJob(job.id, {
        status: 'Processing',
        error: message
      });

      return;
    }

    // Render submissions use the original Flow job ID
    // as their idempotency key.
    //
    // If submission succeeded but saving the provider
    // task ID failed, retrying the same job is safe:
    // the render worker should return the existing task.
    if (
      String(latestJob.jobType || '').toLowerCase().trim() === 'render'
    ) {
      await jobQueue.updateJob(job.id, {
        status: 'Queued',
        error: message
      });

      return;
    }

    await jobQueue.updateJob(job.id, {
      status: 'Failed',
      error: message,
      completedAt: new Date().toISOString()
    });
  } catch (updateError) {
    console.error(
      'Unable to update failed job:',
      updateError.message
    );
  }
}

// ============================================
// VIDEO JOB
// ============================================

async function processVideoQueueJob(job) {
  return processVideoJob(job.id);
}

// ============================================
// VOICE JOB
// ============================================

async function processVoiceQueueJob(job) {
  const result = await processVoiceJob({
    userId: job.userId,
    jobId: job.id,
    projectId: job.projectId,
    sceneId: job.sceneId,
    inputPayload: job.inputPayload || {}
  });

  if (
    !result ||
    !Array.isArray(result.audioAssets) ||
    result.audioAssets.length === 0
  ) {
    throw new Error(
      'Voice processing returned no audio assets.'
    );
  }

  const firstAsset = result.audioAssets[0];

  await jobQueue.updateJob(job.id, {
    status: 'Completed',
    progress: 100,
    storageKey: firstAsset.storageKey,
    outputPayload: {
      audioAssets: result.audioAssets
    },
    completedAt: new Date().toISOString()
  });

  return result;
}

// ============================================
// SCRIPT JOB
// ============================================

async function processScriptQueueJob(job) {
  const result = await processScriptJob({
    jobId: job.id,
    inputPayload: job.inputPayload || {},
    prompt: job.prompt
  });

  if (!result || !result.script) {
    throw new Error(
      'Script processing returned no script.'
    );
  }

  await jobQueue.updateJob(job.id, {
    status: 'Completed',
    progress: 100,
    outputPayload: {
      script: result.script
    },
    completedAt: new Date().toISOString()
  });

  return result;
}

// ============================================
// LIP-SYNC JOB
// ============================================

async function processLipSyncQueueJob(job) {
  const result = await processLipSyncJob({
    userId: job.userId,
    jobId: job.id,
    projectId: job.projectId,
    sceneId: job.sceneId,
    inputPayload: job.inputPayload || {}
  });

  if (
    !result ||
    !result.success ||
    !result.storageKey
  ) {
    throw new Error(
      'Lip-sync processing did not return a saved video.'
    );
  }

  await jobQueue.updateJob(job.id, {
    status: 'Completed',
    progress: 100,
    storageKey: result.storageKey,
    outputPayload: {
      videoAsset: result.asset || null,
      storageKey: result.storageKey,
      contentType: result.contentType || 'video/mp4'
    },
    completedAt: new Date().toISOString()
  });

  return result;
}

// ============================================
// RENDER JOB
// ============================================

async function processRenderQueueJob(job) {
  const result = await createRenderJob({
    ...(job.inputPayload || {}),
    userId: job.userId,
    projectId: job.projectId,
    jobId: job.id
  });

  if (!result || !result.taskId) {
    throw new Error(
      'Render provider did not return a task ID.'
    );
  }

  await jobQueue.updateJob(job.id, {
    status: 'Processing',
    provider: result.provider || job.provider,
    providerTaskId: result.taskId,
    progress: 5,
    workerHeartbeatAt: new Date().toISOString(),
    error: null,
    outputPayload: {
      ...(job.outputPayload || {}),
      renderTaskId: result.taskId
    }
  });

  return result;
}

// ============================================
// JOB DISPATCHER
// ============================================

async function dispatchJob(job) {
  const jobType = String(job.jobType || '')
    .toLowerCase()
    .trim();

  switch (jobType) {
    case 'video':
      return processVideoQueueJob(job);

    case 'voice':
      return processVoiceQueueJob(job);

    case 'script':
      return processScriptQueueJob(job);

    case 'lipsync':
    case 'lip-sync':
      return processLipSyncQueueJob(job);

    case 'render':
      return processRenderQueueJob(job);

    default:
      throw new Error(
        `Unsupported job type: ${job.jobType}`
      );
  }
}

// ============================================
// PROCESS NEXT QUEUED JOB
// ============================================

async function processNextJob() {
  const queuedJobs = await jobQueue.getQueuedJobs(1);

  if (!Array.isArray(queuedJobs) || queuedJobs.length === 0) {
    return {
      processed: false,
      reason: 'NO_QUEUED_JOBS'
    };
  }

  const job = queuedJobs[0];

  if (!job || !job.id) {
    return {
      processed: false,
      reason: 'INVALID_JOB'
    };
  }

  const attempts = Number(job.workerAttempts || 0);

  if (attempts >= MAX_WORKER_ATTEMPTS) {
    await jobQueue.updateJob(job.id, {
      status: 'Failed',
      error: 'Maximum worker attempts exceeded.',
      completedAt: new Date().toISOString()
    });

    return {
      processed: false,
      jobId: job.id,
      reason: 'MAX_ATTEMPTS_EXCEEDED'
    };
  }

  try {
    await jobQueue.incrementAttempt(job.id);

    await jobQueue.heartbeat(job.id);

    const result = await dispatchJob(job);

    return {
      processed: true,
      jobId: job.id,
      jobType: job.jobType,
      result
    };
  } catch (error) {
    console.error(
      `Job ${job.id} failed:`,
      error.message
    );

    await handleJobFailure(job, error);

    return {
      processed: true,
      jobId: job.id,
      failed: true,
      error: error.message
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
  processVoiceQueueJob,
  processScriptQueueJob,
  processLipSyncQueueJob,
  processRenderQueueJob,
  handleJobFailure
};
