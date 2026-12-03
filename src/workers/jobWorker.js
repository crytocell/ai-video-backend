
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
  createRenderJob
} = require('../services/videoRendering');

const MAX_WORKER_ATTEMPTS = 3;

// ============================================
// FAILURE HANDLING
// ============================================

async function markJobFailed(jobId, error) {
  const message = error && error.message
    ? error.message
    : 'Background job failed.';

  try {
    await jobQueue.updateJob(jobId, {
      status: 'Failed',
      error: message,
      completedAt: new Date().toISOString()
    });
  } catch (updateError) {
    throw new Error(
      `Job failed and its status could not be updated: ${updateError.message}`
    );
  }

  return {
    success: false,
    jobId,
    status: 'Failed',
    error: message
  };
}

// ============================================
// VIDEO JOB
// ============================================

async function processVideoQueueJob(job) {
  if (!job || !job.id) {
    throw new Error('A valid video job is required.');
  }

  return processVideoJob(job.id);
}

// ============================================
// VOICE JOB
// ============================================

async function processVoiceQueueJob(job) {
  if (!job || !job.id) {
    throw new Error('A valid voice job is required.');
  }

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
      'Voice generation did not produce any audio assets.'
    );
  }

  const firstAsset = result.audioAssets[0];

  await jobQueue.updateJob(job.id, {
    status: 'Completed',
    progress: 100,
    storageKey: firstAsset.storageKey || null,
    outputPayload: {
      success: true,
      audioAssets: result.audioAssets.map(asset => ({
        id: asset.id,
        name: asset.name,
        storageKey: asset.storageKey,
        contentType: asset.contentType,
        fileSize: asset.fileSize,
        duration: asset.duration,
        text: asset.text,
        accent: asset.accent,
        language: asset.language,
        gender: asset.gender,
        voiceModel: asset.voiceModel
      }))
    },
    completedAt: new Date().toISOString()
  });

  return {
    success: true,
    jobId: job.id,
    status: 'Completed',
    audioAssets: result.audioAssets
  };
}

// ============================================
// SCRIPT JOB
// ============================================

async function processScriptQueueJob(job) {
  if (!job || !job.id) {
    throw new Error('A valid script job is required.');
  }

  const result = await processScriptJob({
    jobId: job.id,
    inputPayload: job.inputPayload || {},
    prompt: job.prompt
  });

  if (!result || !result.script) {
    throw new Error(
      'Script generation did not return a screenplay.'
    );
  }

  await jobQueue.updateJob(job.id, {
    status: 'Completed',
    progress: 100,
    outputPayload: {
      success: true,
      script: result.script
    },
    completedAt: new Date().toISOString()
  });

  return {
    success: true,
    jobId: job.id,
    status: 'Completed',
    script: result.script
  };
}

// ============================================
// RENDER JOB
// ============================================

async function processRenderQueueJob(job) {
  if (!job || !job.id) {
    throw new Error('A valid render job is required.');
  }

  const inputPayload = job.inputPayload || {};

  const result = await createRenderJob({
    ...inputPayload,
    userId: job.userId,
    projectId: job.projectId,
    jobId: job.id
  });

  if (!result || !result.taskId) {
    throw new Error(
      'Render worker did not return a task ID.'
    );
  }

  await jobQueue.updateJob(job.id, {
    status: 'Processing',
    provider: result.provider || 'render-worker',
    providerTaskId: result.taskId,
    progress: 5,
    workerHeartbeatAt: new Date().toISOString(),
    outputPayload: {
      taskId: result.taskId,
      provider: result.provider || 'render-worker',
      status: result.status || 'Processing'
    }
  });

  return {
    success: true,
    jobId: job.id,
    status: 'Processing',
    taskId: result.taskId
  };
}

// ============================================
// JOB DISPATCHER
// ============================================

async function dispatchJob(job) {
  if (!job || !job.id) {
    throw new Error('A valid queued job is required.');
  }

  const jobType = String(
    job.jobType || ''
  ).toLowerCase();

  switch (jobType) {
    case 'video':
      return processVideoQueueJob(job);

    case 'voice':
      return processVoiceQueueJob(job);

    case 'script':
      return processScriptQueueJob(job);

    case 'render':
      return processRenderQueueJob(job);

    case 'lipsync':
      throw new Error(
        'Lip-sync queue processing is not connected yet.'
      );

    default:
      throw new Error(
        `Unsupported job type: ${job.jobType || 'unknown'}.`
      );
  }
}

// ============================================
// MAIN QUEUE WORKER
// ============================================

async function processNextJob() {
  const queuedJobs = await jobQueue.getQueuedJobs(1);

  if (
    !Array.isArray(queuedJobs) ||
    queuedJobs.length === 0
  ) {
    return {
      success: true,
      processed: false,
      reason: 'NO_QUEUED_JOBS'
    };
  }

  const queuedJob = queuedJobs[0];

  if (!queuedJob || !queuedJob.id) {
    return {
      success: false,
      processed: false,
      reason: 'INVALID_QUEUED_JOB'
    };
  }

  try {
    if (
      Number(queuedJob.workerAttempts || 0) >=
      MAX_WORKER_ATTEMPTS
    ) {
      return await markJobFailed(
        queuedJob.id,
        new Error('Maximum worker attempts exceeded.')
      );
    }

    const job = await jobQueue.incrementAttempt(
      queuedJob.id
    );

    if (!job) {
      throw new Error('Unable to claim queued job.');
    }

    await jobQueue.updateJob(job.id, {
      workerHeartbeatAt: new Date().toISOString()
    });

    const result = await dispatchJob(job);

    return {
      success: true,
      processed: true,
      jobId: job.id,
      jobType: job.jobType,
      result
    };
  } catch (error) {
    return markJobFailed(
      queuedJob.id,
      error
    );
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  MAX_WORKER_ATTEMPTS,
  processNextJob,
  dispatchJob,
  processVideoQueueJob,
  processVoiceQueueJob,
  processScriptQueueJob,
  processRenderQueueJob,
  markJobFailed
};
