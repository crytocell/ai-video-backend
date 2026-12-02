
'use strict';

const jobQueue = require('../services/jobQueue');
const mediaService = require('../services/mediaService');
const lipSync = require('../services/lipSync');
const videoRendering = require('../services/videoRendering');

const { processVideoJob } = require('../services/videoGeneration');
const { processVoiceJob } = require('./voiceJobProcessor');

const TERMINAL_STATUSES = [
  'Completed',
  'Failed',
  'Cancelled'
];

function parsePayload(payload) {
  if (!payload) return {};

  if (typeof payload === 'object') return payload;

  try {
    return JSON.parse(payload);
  } catch {
    throw new Error('The job contains invalid JSON input.');
  }
}

function getJobType(job) {
  return String(job.jobType || '').toLowerCase();
}

async function getLatestJob(jobId) {
  return jobQueue.getJob(jobId);
}

async function markJobFailed(jobId, error) {
  const message =
    error?.message || 'The background job failed unexpectedly.';

  try {
    await jobQueue.updateJob(jobId, {
      status: 'Failed',
      error: message
    });
  } catch (updateError) {
    console.error(
      '[JobWorker] Could not update failed job:',
      jobId,
      updateError.message
    );
  }

  return {
    success: false,
    jobId,
    error: message
  };
}

function getMediaBuffer(media, label) {
  const buffer = Buffer.isBuffer(media)
    ? media
    : media?.buffer;

  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw new Error(`${label} could not be retrieved from media storage.`);
  }

  return buffer;
}

function getMediaContentType(media, fallback) {
  return media?.metadata?.contentType ||
    media?.contentType ||
    fallback;
}

// ============================================
// LIP-SYNC PROCESSOR
// ============================================

async function processLipSync(job, payload) {
  const {
    audioStorageKey,
    videoStorageKey,
    audioContentType,
    videoContentType,
    characterId,
    enhanceFace
  } = payload;

  if (!audioStorageKey || !videoStorageKey || !characterId) {
    throw new Error(
      'Lip-sync requires audioStorageKey, videoStorageKey and characterId.'
    );
  }

  const [audioMedia, videoMedia] = await Promise.all([
    mediaService.retrieveMedia({
      userId: job.userId,
      key: audioStorageKey
    }),
    mediaService.retrieveMedia({
      userId: job.userId,
      key: videoStorageKey
    })
  ]);

  const audioBuffer = getMediaBuffer(audioMedia, 'Audio');
  const videoBuffer = getMediaBuffer(videoMedia, 'Video');

  const audioType = getMediaContentType(
    audioMedia,
    audioContentType || 'audio/wav'
  );

  const videoType = getMediaContentType(
    videoMedia,
    videoContentType || 'video/mp4'
  );

  const result = await lipSync.synchronizeDialogue({
    audio: {
      buffer: audioBuffer,
      contentType: audioType
    },
    video: {
      buffer: videoBuffer,
      contentType: videoType
    },
    characterId,
    enhanceFace: enhanceFace !== false
  });

  if (!result?.success || !Buffer.isBuffer(result.video)) {
    throw new Error('Lip-sync provider did not return a valid video.');
  }

  const saved = await mediaService.saveMedia({
    userId: job.userId,
    projectId: job.projectId,
    category: 'videos',
    fileName: `${job.id}-lipsync.mp4`,
    contentType: result.contentType || 'video/mp4',
    buffer: result.video
  });

  if (!saved?.key) {
    throw new Error('Lip-synced video could not be saved.');
  }

  return {
    storageKey: saved.key,
    provider: result.provider || 'lipsync-worker',
    contentType: result.contentType || 'video/mp4',
    fileSize: result.video.length,
    characterId
  };
}

// ============================================
// FINAL RENDER SUBMISSION
// ============================================

async function processRender(job, payload) {
  const result = await videoRendering.createRenderJob({
    ...payload,
    userId: job.userId,
    projectId: job.projectId
  });

  if (!result?.success || !result.taskId) {
    throw new Error(
      'Render worker did not return a valid render task.'
    );
  }

  return {
    externalTaskId: result.taskId,
    provider: 'render-worker',
    status: 'Processing',
    projectId: result.projectId || job.projectId,
    totalDuration: result.totalDuration,
    format: result.format,
    aspectRatio: result.aspectRatio
  };
}

// ============================================
// PROCESS ONE JOB
// ============================================

async function processJob(jobId) {
  if (!jobId) {
    throw new Error('A job ID is required.');
  }

  try {
    const job = await jobQueue.getJob(jobId);

    if (!job) {
      throw new Error('Job was not found.');
    }

    if (TERMINAL_STATUSES.includes(job.status)) {
      return {
        success: job.status === 'Completed',
        skipped: true,
        job
      };
    }

    if (job.status === 'Processing') {
      return {
        success: false,
        skipped: true,
        message: 'This job is already Processing.',
        job
      };
    }

    if (job.status !== 'Queued') {
      return {
        success: false,
        skipped: true,
        message: `Cannot process job with status ${job.status}.`,
        job
      };
    }

    await jobQueue.incrementAttempt(jobId);

    const payload = parsePayload(job.payload);
    const type = getJobType(job);

    console.log(`[JobWorker] Starting ${type}: ${jobId}`);

    // VIDEO GENERATION
    if (type === 'video') {
      await processVideoJob(jobId);

      const latest = await getLatestJob(jobId);

      return {
        success: latest?.status === 'Completed',
        job: latest
      };
    }

    // VOICE GENERATION
    if (type === 'voice') {
      const result = await processVoiceJob({
        userId: job.userId,
        inputPayload: payload
      });

      if (!result?.success) {
        throw new Error(
          result?.error || 'Voice generation failed.'
        );
      }

      const assets = result.audioAssets || [];

      if (!assets.length) {
        throw new Error('Voice generation returned no audio assets.');
      }

      await jobQueue.updateJob(jobId, {
        status: 'Completed',
        progress: 100,
        storageKey: assets[0].storageKey || '',
        output: result,
        error: ''
      });

      return {
        success: true,
        job: await getLatestJob(jobId),
        result
      };
    }

    // LIP-SYNC
    if (type === 'lipsync') {
      const result = await processLipSync(job, payload);

      await jobQueue.updateJob(jobId, {
        status: 'Completed',
        progress: 100,
        storageKey: result.storageKey,
        provider: result.provider,
        output: result,
        error: ''
      });

      return {
        success: true,
        job: await getLatestJob(jobId),
        result
      };
    }

    // FINAL VIDEO RENDER
    if (type === 'render') {
      const result = await processRender(job, payload);

      // This is intentionally NOT Completed.
      // The external render worker must finish first.
      await jobQueue.updateJob(jobId, {
        status: 'Processing',
        provider: result.provider,
        providerTaskId: result.externalTaskId,
        progress: 5,
        output: result,
        error: ''
      });

      return {
        success: true,
        submitted: true,
        job: await getLatestJob(jobId),
        result
      };
    }

    // SCRIPT GENERATION
    if (type === 'script') {
      throw new Error(
        'Script-generation processor has not yet been connected.'
      );
    }

    throw new Error(`Unsupported job type: ${type}`);

  } catch (error) {
    console.error(
      `[JobWorker] Job failed: ${jobId}`,
      error
    );

    const latest = await getLatestJob(jobId).catch(() => null);

    if (
      latest &&
      TERMINAL_STATUSES.includes(latest.status)
    ) {
      return {
        success: latest.status === 'Completed',
        job: latest
      };
    }

    return markJobFailed(jobId, error);
  }
}

// ============================================
// PROCESS NEXT QUEUED JOB
// ============================================

async function processNextJob() {
  const jobs = await jobQueue.getQueuedJobs(1);

  if (!Array.isArray(jobs) || !jobs.length) {
    return {
      success: true,
      processed: false,
      message: 'No queued jobs are available.'
    };
  }

  return processJob(jobs[0].id);
}

module.exports = {
  processJob,
  processNextJob,
  processLipSync,
  processRender
};
