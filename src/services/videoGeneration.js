
'use strict';

const { getJob, updateJob } = require('./jobQueue');
const { selectGpuProvider } = require('./gpuManager');

const huggingfaceLtx = require('../providers/video/huggingfaceLtx');
const lightningWorker = require('../providers/video/lightningWorker');

const MAX_VIDEO_DURATION = 30;
const MAX_SCENE_DURATION = 8.5;

const PROVIDERS = {
  huggingface: huggingfaceLtx,
  'huggingface-ltx': huggingfaceLtx,
  ltx: huggingfaceLtx,
  lightning: lightningWorker,
  'lightning-worker': lightningWorker
};

// ============================================
// HELPERS
// ============================================

function normalizeProviderName(provider) {
  if (typeof provider === 'string') {
    return provider.toLowerCase();
  }

  if (provider && typeof provider === 'object') {
    return String(
      provider.name ||
      provider.id ||
      provider.key ||
      provider.provider ||
      ''
    ).toLowerCase();
  }

  return '';
}

function normalizePayload(job) {
  let payload = job.payload || {};

  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload);
    } catch {
      payload = {};
    }
  }

  return {
    ...payload,
    prompt: job.prompt || payload.prompt || '',
    model: job.model || payload.model || undefined,
    duration: Number(job.duration || payload.duration || 5),
    aspectRatio: job.aspectRatio || payload.aspectRatio || '16:9',
    projectId: job.projectId,
    sceneId: job.sceneId,
    jobId: job.id,
    userId: job.userId
  };
}

function validateVideoPayload(payload) {
  if (
    typeof payload.prompt !== 'string' ||
    !payload.prompt.trim()
  ) {
    return 'A video generation prompt is required.';
  }

  if (payload.prompt.length > 5000) {
    return 'Video prompt must not exceed 5000 characters.';
  }

  if (
    !Number.isFinite(payload.duration) ||
    payload.duration <= 0 ||
    payload.duration > MAX_SCENE_DURATION
  ) {
    return `Individual generated clips must be no longer than ${MAX_SCENE_DURATION} seconds.`;
  }

  if (
    !['16:9', '9:16', '1:1'].includes(payload.aspectRatio)
  ) {
    return 'Unsupported video aspect ratio.';
  }

  return null;
}

function getProviderModule(providerName) {
  return PROVIDERS[providerName] || null;
}

function getSubmissionFunction(providerModule) {
  if (!providerModule) {
    return null;
  }

  const possibleNames = [
    'submitVideo',
    'generateVideo',
    'textToVideo',
    'submitTextToVideo',
    'createVideo'
  ];

  for (const name of possibleNames) {
    if (typeof providerModule[name] === 'function') {
      return providerModule[name].bind(providerModule);
    }
  }

  return null;
}

function normalizeSubmission(result) {
  if (!result || typeof result !== 'object') {
    return null;
  }

  const taskId =
    result.taskId ||
    result.providerTaskId ||
    result.id ||
    result.requestId ||
    null;

  if (!taskId) {
    return null;
  }

  return {
    taskId: String(taskId),
    status: result.status || 'Processing',
    progress: Number(result.progress) || 0,
    output: result.output || result
  };
}

// ============================================
// VIDEO JOB PROCESSOR
// Called by jobWorker.js
// ============================================

async function processVideoJob(jobId) {
  if (!jobId) {
    return {
      success: false,
      error: 'A generation job ID is required.'
    };
  }

  let job;

  try {
    job = await getJob(jobId);

    if (!job) {
      return {
        success: false,
        error: 'Video generation job was not found.'
      };
    }

    if (job.jobType !== 'video') {
      return {
        success: false,
        error: 'This job is not a video generation job.'
      };
    }

    if (
      ['Completed', 'Cancelled', 'Failed'].includes(job.status)
    ) {
      return {
        success: false,
        error: `Cannot process a job with status ${job.status}.`
      };
    }

    const payload = normalizePayload(job);
    const validationError = validateVideoPayload(payload);

    if (validationError) {
      await updateJob(jobId, {
        status: 'Failed',
        error: validationError
      });

      return {
        success: false,
        error: validationError
      };
    }

    // The final assembled video may be up to 30 seconds.
    // Each individual provider-generated scene is limited
    // to 8.5 seconds.

    if (payload.totalDuration !== undefined) {
      const totalDuration = Number(payload.totalDuration);

      if (
        !Number.isFinite(totalDuration) ||
        totalDuration <= 0 ||
        totalDuration > MAX_VIDEO_DURATION
      ) {
        return {
          success: false,
          error: `Final video duration cannot exceed ${MAX_VIDEO_DURATION} seconds.`
        };
      }
    }

    // Respect an explicitly assigned provider when present.
    // Otherwise ask the GPU manager for an enabled provider.

    let selectedProvider = job.provider || null;

    if (!selectedProvider) {
      const selection = await selectGpuProvider();

      if (!selection || !selection.provider) {
        const message =
          'No enabled video-generation provider is currently available.';

        await updateJob(jobId, {
          status: 'Failed',
          error: message
        });

        return {
          success: false,
          error: message
        };
      }

      selectedProvider = selection.provider;
    }

    const providerName = normalizeProviderName(selectedProvider);
    const providerModule = getProviderModule(providerName);

    if (!providerModule) {
      const message =
        `Unsupported or unavailable video provider: ${providerName || 'unknown'}.`;

      await updateJob(jobId, {
        status: 'Failed',
        error: message
      });

      return {
        success: false,
        error: message
      };
    }

    const submit = getSubmissionFunction(providerModule);

    if (!submit) {
      const message =
        `The ${providerName} provider does not expose a recognized video submission function.`;

      await updateJob(jobId, {
        status: 'Failed',
        error: message
      });

      return {
        success: false,
        error: message
      };
    }

    // Submit the generation request to the external worker.
    const submission = await submit(payload);
    const normalized = normalizeSubmission(submission);

    if (!normalized) {
      const message =
        'The video provider did not return a valid generation task ID.';

      await updateJob(jobId, {
        status: 'Failed',
        error: message
      });

      return {
        success: false,
        error: message
      };
    }

    // Save the provider task ID so renderStatusMonitor
    // and the worker scheduler can track the generation.

    await updateJob(jobId, {
      status: 'Processing',
      provider: providerName,
      providerTaskId: normalized.taskId,
      progress: normalized.progress,
      output: normalized.output,
      error: null
    });

    return {
      success: true,
      jobId,
      provider: providerName,
      providerTaskId: normalized.taskId,
      status: normalized.status,
      progress: normalized.progress
    };

  } catch (error) {
    console.error('Video generation service error:', {
      jobId,
      message: error.message
    });

    return {
      success: false,
      error: error.message || 'Video generation could not be started.'
    };
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  processVideoJob,
  normalizePayload,
  validateVideoPayload
};
