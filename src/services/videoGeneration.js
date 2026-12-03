

'use strict';

const jobQueue = require('./jobQueue');
const { selectGpuProvider } = require('./gpuManager');

const huggingfaceLtx = require('../providers/video/huggingfaceLtx');
const lightningWorker = require('../providers/video/lightningWorker');

const MAX_SCENE_DURATION = 8.5;
const MAX_TOTAL_DURATION = 30;

const SUPPORTED_ASPECT_RATIOS = [
  '16:9',
  '9:16',
  '1:1'
];

// ============================================
// NORMALIZE JOB
// ============================================

function normalizeJob(job) {
  if (!job) {
    throw new Error('Video generation job not found.');
  }

  const payload = job.payload || {};

  const prompt = String(
    payload.prompt || payload.description || ''
  ).trim();

  if (!prompt) {
    throw new Error('A video generation prompt is required.');
  }

  const duration = Number(
    payload.duration || payload.sceneDuration || 5
  );

  const totalDuration = Number(
    payload.totalDuration || duration
  );

  const aspectRatio = payload.aspectRatio || '16:9';

  if (
    !Number.isFinite(duration) ||
    duration <= 0 ||
    duration > MAX_SCENE_DURATION
  ) {
    throw new Error(
      `Scene duration must be between 0 and ${MAX_SCENE_DURATION} seconds.`
    );
  }

  if (
    !Number.isFinite(totalDuration) ||
    totalDuration <= 0 ||
    totalDuration > MAX_TOTAL_DURATION
  ) {
    throw new Error(
      `Total video duration cannot exceed ${MAX_TOTAL_DURATION} seconds.`
    );
  }

  if (!SUPPORTED_ASPECT_RATIOS.includes(aspectRatio)) {
    throw new Error('Unsupported video aspect ratio.');
  }

  return {
    jobId: job.id,
    userId: job.userId,
    projectId: job.projectId,
    sceneId: job.sceneId,

    prompt,
    negativePrompt: payload.negativePrompt || '',
    duration,
    totalDuration,
    aspectRatio,

    model: payload.model || job.model || null,
    seed: payload.seed ?? null,

    inputPayload: payload
  };
}

// ============================================
// PROVIDER NORMALIZATION
// ============================================

function normalizeProviderName(provider) {
  if (typeof provider === 'string') {
    return provider.toLowerCase();
  }

  if (provider && typeof provider === 'object') {
    return String(
      provider.id ||
      provider.name ||
      provider.provider ||
      ''
    ).toLowerCase();
  }

  return '';
}

function getProviderAdapter(provider) {
  const name = normalizeProviderName(provider);

  if (
    name.includes('huggingface') ||
    name.includes('ltx') ||
    name.includes('hf')
  ) {
    return {
      name: 'huggingface-ltx',
      adapter: huggingfaceLtx
    };
  }

  if (name.includes('lightning')) {
    return {
      name: 'lightning-worker',
      adapter: lightningWorker
    };
  }

  throw new Error(
    `No video adapter is configured for provider: ${name || 'unknown'}.`
  );
}

function normalizeProviderResult(result) {
  if (!result || typeof result !== 'object') {
    throw new Error('Video provider returned an invalid response.');
  }

  const taskId =
    result.taskId ||
    result.providerTaskId ||
    result.id ||
    result.requestId;

  if (!taskId) {
    throw new Error(
      'Video provider did not return a task ID.'
    );
  }

  return {
    taskId: String(taskId),
    status: result.status || 'Processing',
    progress: Number(result.progress) || 0,
    output: result.output || result
  };
}

// ============================================
// PROVIDER SUBMISSION
// ============================================

async function submitToProvider(adapter, input) {
  const methods = [
    'submitVideo',
    'generateVideo',
    'textToVideo',
    'submitTextToVideo',
    'createVideo'
  ];

  for (const method of methods) {
    if (typeof adapter[method] === 'function') {
      return adapter[method](input);
    }
  }

  throw new Error(
    'The selected video provider has no supported submission method.'
  );
}

// ============================================
// PROCESS VIDEO JOB
// ============================================

async function processVideoJob(jobId) {
  const job = await jobQueue.getJob(jobId);

  if (!job) {
    throw new Error('Video generation job not found.');
  }

  if (job.jobType !== 'video') {
    throw new Error('This is not a video generation job.');
  }

  if (job.status !== 'Processing') {
    throw new Error(
      `Cannot submit video job with status ${job.status}.`
    );
  }

  const input = normalizeJob(job);

  let selectedProvider;

  if (job.provider) {
    selectedProvider = job.provider;
  } else {
    const selection = await selectGpuProvider();

    selectedProvider =
      selection.provider ||
      selection;

    if (!selectedProvider) {
      throw new Error('No available video provider was selected.');
    }
  }

  const selected = getProviderAdapter(selectedProvider);

  const providerInput = {
    ...input,
    provider: selected.name
  };

  const providerResult = await submitToProvider(
    selected.adapter,
    providerInput
  );

  const normalized = normalizeProviderResult(providerResult);

  await jobQueue.updateJob(jobId, {
    status: 'Processing',
    provider: selected.name,
    providerTaskId: normalized.taskId,
    progress: normalized.progress,
    output: normalized.output,
    error: null
  });

  return {
    success: true,
    pending: true,
    processed: true,

    jobId,

    provider: selected.name,
    providerTaskId: normalized.taskId,

    status: normalized.status,
    progress: normalized.progress
  };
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
