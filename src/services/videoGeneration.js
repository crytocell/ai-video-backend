
const { getTable } = require('../config/database');

const ALLOWED_RATIOS = [
  '1280:720',
  '720:1280',
  '960:960'
];

const MIN_DURATION = 5;
const MAX_DURATION = 30;

// Split a finished video into shorter scenes.
// Actual scene generation will be handled by GPU workers.
const createScenePlan = (duration) => {
  const scenes = [];
  const sceneLength = 5;

  let remaining = Number(duration);
  let sceneNumber = 1;
  let startTime = 0;

  while (remaining > 0) {
    const length = Math.min(sceneLength, remaining);

    scenes.push({
      sceneNumber,
      startTime,
      duration: length,
      status: 'Queued'
    });

    startTime += length;
    remaining -= length;
    sceneNumber++;
  }

  return scenes;
};

const getStatus = (status) => {
  const value = String(status || '').toLowerCase();

  const statuses = {
    queued: 'Queued',
    pending: 'Queued',
    submitting: 'Queued',
    processing: 'Processing',
    running: 'Processing',
    completed: 'Completed',
    succeeded: 'Completed',
    failed: 'Failed',
    canceled: 'Canceled',
    cancelled: 'Canceled'
  };

  return statuses[value] || 'Queued';
};

const findJob = async (jobId, userId) => {
  let job;

  try {
    job = await getTable('GENERATION_JOBS').find(jobId);
  } catch {
    const error = new Error('Generation job not found');
    error.status = 404;
    throw error;
  }

  if (job.get('UserId') !== userId) {
    const error = new Error('Generation job not found');
    error.status = 404;
    throw error;
  }

  return job;
};

const publicJob = (job) => ({
  id: job.id,
  status: getStatus(job.get('Status')),
  progress: Number(job.get('Progress')) || 0,
  duration: Number(job.get('Duration')) || 0,
  videoUrl: job.get('VideoUrl') || null,
  error: job.get('Error') || null
});

// Create a new video generation request.
exports.createVideo = async ({
  userId,
  projectId,
  prompt,
  duration = 10,
  aspectRatio = '1280:720'
}) => {
  const cleanPrompt = String(prompt || '').trim();
  const videoDuration = Number(duration);

  if (cleanPrompt.length < 10) {
    throw new Error(
      'Video prompt must contain at least 10 characters'
    );
  }

  if (cleanPrompt.length > 2000) {
    throw new Error('Video prompt is too long');
  }

  if (
    !Number.isInteger(videoDuration) ||
    videoDuration < MIN_DURATION ||
    videoDuration > MAX_DURATION
  ) {
    throw new Error(
      'Video duration must be between 5 and 30 seconds'
    );
  }

  if (!ALLOWED_RATIOS.includes(aspectRatio)) {
    throw new Error('Unsupported video aspect ratio');
  }

  const scenePlan = createScenePlan(videoDuration);

  const job = await getTable('GENERATION_JOBS').create({
    UserId: userId,
    ProjectId: projectId || '',

    Provider: 'GPU_QUEUE',
    ProviderTaskId: '',

    Prompt: cleanPrompt,
    Model: 'OPEN_SOURCE_VIDEO_MODEL',

    Duration: videoDuration,
    AspectRatio: aspectRatio,

    Status: 'Queued',
    Progress: 0,

    Error: '',

    CreatedAt: new Date().toISOString()
  });

  return {
    id: job.id,
    status: 'Queued',
    duration: videoDuration,
    totalScenes: scenePlan.length,
    scenes: scenePlan,
    message: 'Video request saved and waiting for an available GPU worker.'
  };
};

// Check the generation status.
exports.checkVideo = async ({ jobId, userId }) => {
  const job = await findJob(jobId, userId);

  return publicJob(job);
};

// Cancel a queued or processing job.
exports.cancelVideo = async ({ jobId, userId }) => {
  const job = await findJob(jobId, userId);

  const currentStatus = getStatus(job.get('Status'));

  if (
    currentStatus === 'Completed' ||
    currentStatus === 'Failed' ||
    currentStatus === 'Canceled'
  ) {
    throw new Error(
      `Cannot cancel a ${currentStatus.toLowerCase()} job`
    );
  }

  // A queued job can safely be cancelled immediately.
  // Processing jobs require a connected worker cancellation adapter.
  if (currentStatus === 'Processing') {
    const error = new Error(
      'Processing-job cancellation is not yet supported by the GPU worker'
    );
    error.status = 409;
    throw error;
  }

  await getTable('GENERATION_JOBS').update(job.id, {
    Status: 'Canceled',
    Error: 'Cancelled by user'
  });

  return {
    id: job.id,
    status: 'Canceled'
  };
};
