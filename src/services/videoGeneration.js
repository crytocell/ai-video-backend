
'use strict';

const jobQueue = require('./jobQueue');
const { selectGpuProvider } = require('./gpuManager');
const { withLock } = require('./workerLock');

const huggingfaceLtx = require('../providers/video/huggingfaceLtx');
const lightningWorker = require('../providers/video/lightningWorker');

const MAX_SCENE_DURATION = 8.5;
const MAX_VIDEO_DURATION = 30;

const ALLOWED_ASPECT_RATIOS = [
  '16:9',
  '9:16',
  '1:1'
];

function normalizeJob(job) {
  if (!job) {
    throw new Error('Video job is required.');
  }

  const payload = job.inputPayload || {};

  const prompt = String(
    payload.prompt ||
    payload.description ||
    job.prompt ||
    ''
  ).trim();

  if (!prompt) {
    throw new Error('A video prompt is required.');
  }

  const duration = Number(
    payload.duration ||
    job.duration ||
    0
  );

  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('A valid video duration is required.');
  }

  if (duration > MAX_SCENE_DURATION) {
    throw new Error(
      `Individual video scenes cannot exceed ${MAX_SCENE_DURATION} seconds.`
    );
  }

  const totalDuration = Number(
    payload.totalDuration ||
    payload.total_duration ||
    duration
  );

  if (
    !Number.isFinite(totalDuration) ||
    totalDuration <= 0 ||
    totalDuration > MAX_VIDEO_DURATION
  ) {
    throw new Error(
      `The assembled video cannot exceed ${MAX_VIDEO_DURATION} seconds.`
    );
  }

  const aspectRatio = String(
    payload.aspectRatio ||
    job.aspectRatio ||
    '16:9'
  );

  if (!ALLOWED_ASPECT_RATIOS.includes(aspectRatio)) {
    throw new Error('Unsupported video aspect ratio.');
  }

  return {
    prompt,
    negativePrompt:
      payload.negativePrompt ||
      payload.negative_prompt ||
      '',
    duration,
    totalDuration,
    aspectRatio,
    model: payload.model || job.model || null,
    seed: payload.seed ?? null,
    projectId: job.projectId,
    sceneId: job.sceneId
  };
}

function getProviderAdapter(provider) {
  const name = String(provider || '').toLowerCase();

  if (
    name.includes('huggingface') ||
    name.includes('ltx') ||
    name === 'hf'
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
    `Unsupported video provider: ${provider || 'unknown'}`
  );
}

function normalizeProviderResult(result) {
  if (!result || typeof result !== 'object') {
    throw new Error(
      'Video provider returned an invalid response.'
    );
  }

  const taskId =
    result.taskId ||
    result.task_id ||
    result.providerTaskId ||
    result.id ||
    result.event_id;

  if (!taskId) {
    throw new Error(
      'Video provider did not return a task ID.'
    );
  }

  return {
    taskId: String(taskId),
    status: result.status || 'Processing',
    progress: Number(result.progress) || 1,
    provider: result.provider || null,
    pending: true
  };
}

async function submitToProvider(adapter, specification) {
  if (
    !adapter ||
    typeof adapter.submitVideo !== 'function'
  ) {
    throw new Error(
      'The selected video provider does not support video submission.'
    );
  }

  return adapter.submitVideo({
    prompt: specification.prompt,
    negativePrompt: specification.negativePrompt,
    duration: specification.duration,
    aspectRatio: specification.aspectRatio,
    model: specification.model,
    seed: specification.seed
  });
}

async function processVideoJobLocked(jobId) {
  // Always reload the job after acquiring the lock.
  const job = await jobQueue.getJob(jobId);

  if (!job) {
    throw new Error('Video job not found.');
  }

  if (job.jobType !== 'video') {
    throw new Error('This job is not a video-generation job.');
  }

  if (job.status !== 'Processing') {
    throw new Error(
      'Video job must be Processing before provider submission.'
    );
  }

  // Another worker may already have submitted this job.
  if (job.providerTaskId) {
    return {
      success: true,
      pending: true,
      provider: job.provider,
      providerTaskId: job.providerTaskId,
      taskId: job.providerTaskId,
      status: 'Processing',
      progress: Number(job.progress) || 1
    };
  }

  const specification = normalizeJob(job);

  let selectedProvider;

  if (job.provider) {
    selectedProvider = getProviderAdapter(job.provider);
  } else {
    const selection = await selectGpuProvider();

    if (!selection || !selection.provider) {
      throw new Error(
        'No available video provider was selected.'
      );
    }

    selectedProvider = getProviderAdapter(
      selection.provider
    );
  }

  const response = await submitToProvider(
    selectedProvider.adapter,
    specification
  );

  const normalized = normalizeProviderResult(response);

  const provider = normalized.provider ||
    selectedProvider.name;

  // Save the provider task ID before returning to the worker.
  await jobQueue.updateJob(jobId, {
    provider,
    providerTaskId: normalized.taskId,
    status: 'Processing',
    progress: normalized.progress,
    prompt: specification.prompt,
    duration: specification.duration,
    aspectRatio: specification.aspectRatio,
    workerHeartbeatAt: new Date().toISOString(),
    error: null
  });

  return {
    success: true,
    pending: true,
    provider,
    providerTaskId: normalized.taskId,
    taskId: normalized.taskId,
    status: 'Processing',
    progress: normalized.progress
  };
}

async function processVideoJob(jobId) {
  if (!jobId) {
    throw new Error('Video job ID is required.');
  }

  return withLock(
    `video-submit-${jobId}`,
    async () => processVideoJobLocked(jobId)
  );
}

module.exports = {
  MAX_SCENE_DURATION,
  MAX_VIDEO_DURATION,
  ALLOWED_ASPECT_RATIOS,
  normalizeJob,
  normalizeProviderResult,
  getProviderAdapter,
  submitToProvider,
  processVideoJob
};
