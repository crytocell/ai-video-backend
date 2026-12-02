
const { getTable } = require('../config/database');
const runway = require('../providers/video/runway');

const ALLOWED_RATIOS = [
  '1280:720',
  '720:1280',
  '960:960'
];

const ALLOWED_DURATIONS = [5, 10];

const getStatus = (status) => {
  const value = String(status || '').toUpperCase();

  if (['SUCCEEDED', 'COMPLETED'].includes(value)) {
    return 'Completed';
  }

  if (['FAILED', 'ERROR'].includes(value)) {
    return 'Failed';
  }

  if (['CANCELED', 'CANCELLED'].includes(value)) {
    return 'Canceled';
  }

  if (['RUNNING', 'PROCESSING'].includes(value)) {
    return 'Processing';
  }

  return 'Pending';
};

const extractVideoUrl = (task) => {
  const output = task.output;

  if (typeof output === 'string') {
    return output;
  }

  if (Array.isArray(output)) {
    const item = output.find(
      value => typeof value === 'string'
    );

    return item || null;
  }

  if (output && typeof output === 'object') {
    return output.video_url ||
      output.videoUrl ||
      output.url ||
      null;
  }

  return task.video_url || null;
};

exports.createVideo = async ({
  userId,
  projectId,
  prompt,
  duration,
  aspectRatio
}) => {
  if (!prompt || prompt.trim().length < 10) {
    throw new Error('Video prompt must contain at least 10 characters');
  }

  if (prompt.length > 2000) {
    throw new Error('Video prompt is too long');
  }

  if (!ALLOWED_DURATIONS.includes(Number(duration))) {
    throw new Error('Unsupported video duration');
  }

  if (!ALLOWED_RATIOS.includes(aspectRatio)) {
    throw new Error('Unsupported video aspect ratio');
  }

  // Save the job before requesting generation.
  const job = await getTable('GENERATION_JOBS').create({
    UserId: userId,
    ProjectId: projectId || '',
    Provider: 'Runway',
    Prompt: prompt.trim(),
    Model: 'seedance2_5',
    Duration: Number(duration),
    AspectRatio: aspectRatio,
    Status: 'Submitting',
    Progress: 0,
    CreatedAt: new Date().toISOString()
  });

  try {
    const generated = await runway.createTextVideo({
      prompt: prompt.trim(),
      duration: Number(duration),
      aspectRatio,
      model: 'seedance2_5'
    });

    await getTable('GENERATION_JOBS').update(job.id, {
      ProviderTaskId: generated.taskId,
      Status: 'Pending'
    });

    return {
      id: job.id,
      providerTaskId: generated.taskId,
      status: 'Pending'
    };

  } catch (error) {
    await getTable('GENERATION_JOBS').update(job.id, {
      Status: 'Failed',
      Error: String(error.message).slice(0, 1000)
    });

    throw error;
  }
};

exports.checkVideo = async ({ jobId, userId }) => {
  const job = await getTable('GENERATION_JOBS').find(jobId);

  if (job.get('UserId') !== userId) {
    const error = new Error('Generation job not found');
    error.status = 404;
    throw error;
  }

  const taskId = job.get('ProviderTaskId');

  if (!taskId) {
    return {
      id: job.id,
      status: job.get('Status'),
      progress: job.get('Progress') || 0
    };
  }

  if (['Completed', 'Failed', 'Canceled'].includes(
    job.get('Status')
  )) {
    return {
      id: job.id,
      status: job.get('Status'),
      progress: job.get('Progress') || 0,
      videoUrl: job.get('VideoUrl') || null,
      error: job.get('Error') || null
    };
  }

  const task = await runway.getTask(taskId);
  const status = getStatus(task.status);

  const updates = {
    Status: status,
    Progress: Number(task.progress) || 0
  };

  if (status === 'Completed') {
    const videoUrl = extractVideoUrl(task);

    if (!videoUrl) {
      throw new Error(
        'Runway completed the task without returning a video URL'
      );
    }

    updates.VideoUrl = videoUrl;
    updates.Progress = 100;
    updates.CompletedAt = new Date().toISOString();

    await getTable('GENERATED_ASSETS').create({
      ProjectId: job.get('ProjectId') || '',
      JobId: job.id,
      Type: 'Video',
      FileUrl: videoUrl,
      Provider: 'Runway',
      CreatedAt: new Date().toISOString()
    });
  }

  if (status === 'Failed') {
    updates.Error = String(
      task.error || 'Video generation failed'
    ).slice(0, 1000);
  }

  await getTable('GENERATION_JOBS').update(
    job.id,
    updates
  );

  return {
    id: job.id,
    status,
    progress: updates.Progress,
    videoUrl: updates.VideoUrl || null,
    error: updates.Error || null
  };
};

exports.cancelVideo = async ({ jobId, userId }) => {
  const job = await getTable('GENERATION_JOBS').find(jobId);

  if (job.get('UserId') !== userId) {
    const error = new Error('Generation job not found');
    error.status = 404;
    throw error;
  }

  const taskId = job.get('ProviderTaskId');

  if (!taskId) {
    throw new Error('No provider task exists for this job');
  }

  await runway.cancelTask(taskId);

  await getTable('GENERATION_JOBS').update(job.id, {
    Status: 'Canceled'
  });

  return {
    id: job.id,
    status: 'Canceled'
  };
};
