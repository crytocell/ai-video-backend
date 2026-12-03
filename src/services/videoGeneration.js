
'use strict';

const {
  getJob,
  updateJob
} = require('./jobQueue');

const {
  selectGpuProvider
} = require('./gpuManager');

const huggingfaceLtx = require('../providers/video/huggingfaceLtx');
const lightningWorker = require('../providers/video/lightningWorker');

// ============================================
// CONFIGURATION
// ============================================

const MAX_SCENE_DURATION = 8.5;
const MAX_VIDEO_DURATION = 30;
const MAX_PROMPT_LENGTH = 5000;

const ALLOWED_ASPECT_RATIOS = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4'
];

const PROVIDER_METHODS = [
  'submitVideo',
  'generateVideo',
  'textToVideo',
  'submitTextToVideo',
  'createVideo'
];

// ============================================
// HELPERS
// ============================================

function parsePayload(value) {
  if (!value) return {};

  if (typeof value === 'object') {
    return value;
  }

  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      throw new Error(
        'Video job contains invalid input payload JSON.'
      );
    }
  }

  return {};
}

function normalizeJob(job) {
  const payload = parsePayload(
    job.inputPayload || job.payload || job.InputPayload
  );

  const prompt = String(
    job.prompt ||
    payload.prompt ||
    ''
  ).trim();

  const duration = Number(
    job.duration ??
    payload.duration ??
    5
  );

  const aspectRatio = String(
    job.aspectRatio ||
    payload.aspectRatio ||
    '16:9'
  );

  if (!prompt || prompt.length > MAX_PROMPT_LENGTH) {
    throw new Error(
      'Video generation requires a valid prompt.'
    );
  }

  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > MAX_SCENE_DURATION
  ) {
    throw new Error(
      `Scene duration cannot exceed ${MAX_SCENE_DURATION} seconds.`
    );
  }

  if (
    !ALLOWED_ASPECT_RATIOS.includes(aspectRatio)
  ) {
    throw new Error(
      'Unsupported video aspect ratio.'
    );
  }

  const totalDuration = Number(
    payload.totalDuration ?? duration
  );

  if (
    !Number.isFinite(totalDuration) ||
    totalDuration <= 0 ||
    totalDuration > MAX_VIDEO_DURATION
  ) {
    throw new Error(
      `Final video duration cannot exceed ${MAX_VIDEO_DURATION} seconds.`
    );
  }

  return {
    jobId: job.id || job.recordId,
    userId: job.userId || payload.userId,
    projectId: job.projectId || payload.projectId,
    sceneId: job.sceneId || payload.sceneId || null,
    prompt,
    duration,
    aspectRatio,
    model: job.model || payload.model || null,
    negativePrompt:
      payload.negativePrompt || '',
    seed: payload.seed ?? null,
    inputPayload: payload
  };
}

function getProviderName(provider) {
  if (typeof provider === 'string') {
    return provider.toLowerCase();
  }

  if (!provider || typeof provider !== 'object') {
    return '';
  }

  return String(
    provider.name ||
    provider.id ||
    provider.key ||
    provider.provider ||
    provider.type ||
    ''
  ).toLowerCase();
}

function getProviderAdapter(providerName) {
  if (
    providerName.includes('huggingface') ||
    providerName.includes('ltx')
  ) {
    return huggingfaceLtx;
  }

  if (
    providerName.includes('lightning')
  ) {
    return lightningWorker;
  }

  throw new Error(
    `Unsupported video provider: ${providerName || 'unknown'}.`
  );
}

function getSubmitMethod(adapter) {
  for (const method of PROVIDER_METHODS) {
    if (typeof adapter[method] === 'function') {
      return adapter[method].bind(adapter);
    }
  }

  throw new Error(
    'Selected video provider does not expose a supported submission method.'
  );
}

function normalizeProviderResult(result) {
  if (!result || typeof result !== 'object') {
    throw new Error(
      'Video provider returned an invalid response.'
    );
  }

  if (result.success === false) {
    throw new Error(
      result.message ||
      result.error ||
      'Video provider rejected the generation request.'
    );
  }

  const taskId =
    result.taskId ||
    result.providerTaskId ||
    result.id ||
    result.requestId;

  if (!taskId) {
    throw new Error(
      'Video provider did not return a generation task ID.'
    );
  }

  return {
    taskId: String(taskId),
    status: result.status || 'queued',
    progress: Number(result.progress) || 0,
    output: result
  };
}

// ============================================
// PROCESS VIDEO JOB
// ============================================

async function processVideoJob(jobId) {
  if (!jobId || typeof jobId !== 'string') {
    throw new Error(
      'A valid video job ID is required.'
    );
  }

  let job;

  try {
    job = await getJob(jobId);

    if (!job) {
      throw new Error('Video generation job not found.');
    }

    const normalized = normalizeJob(job);

    // Use an assigned provider if one exists.
    // Otherwise select an available configured provider.
    let selectedProvider = job.provider;

    if (!selectedProvider) {
      const selection = await selectGpuProvider();

      selectedProvider =
        selection.provider;
    }

    const providerName = getProviderName(
      selectedProvider
    );

    if (!providerName) {
      throw new Error(
        'GPU manager did not return a valid provider.'
      );
    }

    const adapter = getProviderAdapter(
      providerName
    );

    const submit = getSubmitMethod(adapter);

    // Send the normalized generation request.
    const providerResult = await submit({
      jobId: normalized.jobId,
      userId: normalized.userId,
      projectId: normalized.projectId,
      sceneId: normalized.sceneId,
      prompt: normalized.prompt,
      duration: normalized.duration,
      aspectRatio: normalized.aspectRatio,
      model: normalized.model,
      negativePrompt: normalized.negativePrompt,
      seed: normalized.seed,
      inputPayload: normalized.inputPayload
    });

    const normalizedResult =
      normalizeProviderResult(providerResult);

    // The provider has accepted the task.
    // It is still processing externally.
    await updateJob(jobId, {
      status: 'Processing',
      provider: providerName,
      providerTaskId: normalizedResult.taskId,
      progress: normalizedResult.progress,
      output: normalizedResult.output,
      error: null
    });

    return {
      success: true,
      pending: true,
      processed: true,
      jobId,
      provider: providerName,
      providerTaskId: normalizedResult.taskId,
      status: normalizedResult.status,
      progress: normalizedResult.progress
    };

  } catch (error) {
    // Preserve the original error for jobWorker retry handling.
    throw error;
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  processVideoJob,
  normalizeJob,
  normalizeProviderResult,
  getProviderAdapter
};
