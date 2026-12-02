
// src/services/videoGeneration.js

const { getTable } = require('../config/database');
const ltx = require('../providers/video/huggingfaceLtx');

const MIN_DURATION = 3;
const MAX_DURATION = 8.5;

const ALLOWED_RATIOS = [
  '1280:720',
  '720:1280',
  '960:960'
];

const publicJob = (job) => ({
  id: job.id,
  status: job.get('Status'),
  progress: Number(job.get('Progress')) || 0,
  duration: Number(job.get('Duration')) || 0,
  videoUrl: job.get('VideoUrl') || null,
  error: job.get('Error') || null
});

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

const dispatchWorker = async (jobId) => {
  const appUrl = process.env.APP_URL;
  const secret = process.env.WORKER_SECRET;

  if (!appUrl || !secret) {
    throw new Error('Background worker configuration is missing');
  }

  const response = await fetch(
    `${appUrl.replace(/\/+$/, '')}/.netlify/functions/video-worker-background`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Worker-Secret': secret
      },
      body: JSON.stringify({ jobId }),
      signal: AbortSignal.timeout(15000)
    }
  );

  if (!response.ok) {
    throw new Error(
      `Unable to start video worker: HTTP ${response.status}`
    );
  }
};

exports.createVideo = async ({
  userId,
  projectId,
  prompt,
  duration = 5,
  aspectRatio = '1280:720'
}) => {
  const cleanPrompt = String(prompt || '').trim();
  const videoDuration = Number(duration);

  if (cleanPrompt.length < 10 || cleanPrompt.length > 2000) {
    throw new Error('Prompt must contain between 10 and 2000 characters');
  }

  if (
    !Number.isFinite(videoDuration) ||
    videoDuration < MIN_DURATION ||
    videoDuration > MAX_DURATION
  ) {
    throw new Error(
      'The first video model supports clips between 3 and 8.5 seconds'
    );
  }

  if (!ALLOWED_RATIOS.includes(aspectRatio)) {
    throw new Error('Unsupported video aspect ratio');
  }

  const job = await getTable('GENERATION_JOBS').create({
    UserId: userId,
    ProjectId: projectId || '',
    Provider: 'Hugging Face',
    ProviderTaskId: '',
    Prompt: cleanPrompt,
    Model: 'LTX-Video-Distilled',
    Duration: videoDuration,
    AspectRatio: aspectRatio,
    Status: 'Queued',
    Progress: 0,
    Error: '',
    CreatedAt: new Date().toISOString()
  });

  try {
    await dispatchWorker(job.id);
  } catch (error) {
    await getTable('GENERATION_JOBS').update(job.id, {
      Status: 'Failed',
      Error: String(error.message).slice(0, 1000)
    });

    throw error;
  }

  return {
    id: job.id,
    status: 'Queued',
    duration: videoDuration,
    message: 'Your video has entered the generation queue.'
  };
};

exports.processVideoJob = async (jobId) => {
  const table = getTable('GENERATION_JOBS');
  const job = await table.find(jobId);

  const currentStatus = job.get('Status');

  if (
    ['Completed', 'Failed', 'Canceled'].includes(currentStatus)
  ) {
    return;
  }

  try {
    await table.update(jobId, {
      Status: 'Processing',
      Progress: 10
    });

    const submitted = await ltx.submitTextToVideo({
      prompt: job.get('Prompt'),
      duration: Number(job.get('Duration')),
      aspectRatio: job.get('AspectRatio')
    });

    await table.update(jobId, {
      ProviderTaskId: submitted.eventId,
      Progress: 20
    });

    const result = await ltx.waitForVideo(submitted.eventId);

    const latestJob = await table.find(jobId);

    if (latestJob.get('Status') === 'Canceled') {
      return;
    }

    await table.update(jobId, {
      Status: 'Completed',
      VideoUrl: result.videoUrl,
      Progress: 100,
      CompletedAt: new Date().toISOString(),
      Error: ''
    });

    await getTable('GENERATED_ASSETS').create({
      ProjectId: job.get('ProjectId') || '',
      JobId: jobId,
      Type: 'Video',
      FileUrl: result.videoUrl,
      Provider: 'Hugging Face',
      CreatedAt: new Date().toISOString()
    });

  } catch (error) {
    console.error('Video worker failed:', error.message);

    await table.update(jobId, {
      Status: 'Failed',
      Error: String(error.message).slice(0, 1000)
    });
  }
};

exports.checkVideo = async ({ jobId, userId }) => {
  const job = await findJob(jobId, userId);
  return publicJob(job);
};

exports.cancelVideo = async ({ jobId, userId }) => {
  const job = await findJob(jobId, userId);
  const status = job.get('Status');

  if (['Completed', 'Failed', 'Canceled'].includes(status)) {
    throw new Error(`Cannot cancel a ${status.toLowerCase()} job`);
  }

  if (status === 'Processing') {
    const error = new Error(
      'This video is already processing and cannot yet be interrupted'
    );
    error.status = 409;
    throw error;
  }

  await getTable('GENERATION_JOBS').update(jobId, {
    Status: 'Canceled',
    Error: 'Cancelled by user'
  });

  return {
    id: jobId,
    status: 'Canceled'
  };
};
