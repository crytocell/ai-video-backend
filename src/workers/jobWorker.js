
'use strict';

const jobQueue = require('../services/jobQueue');
const mediaService = require('../services/mediaService');
const lipSync = require('../services/lipSync');
const videoRendering = require('../services/videoRendering');

const {
  processVideoJob
} = require('../services/videoGeneration');
const { processVoiceJob } = require('./voiceJobProcessor');

const { withLock } = require('../services/workerLock');

function getPayload(job) {
  if (!job.payload) return {};

  if (typeof job.payload === 'string') {
    try {
      return JSON.parse(job.payload);
    } catch (error) {
      throw new Error('Job payload contains invalid JSON.');
    }
  }

  return job.payload;
}

// ============================================
// PROCESS A JOB AFTER LOCK ACQUISITION
// ============================================

async function processJobLocked(jobId) {
  const job = await jobQueue.getJob(jobId);

  if (!job) {
    return {
      success: false,
      processed: false,
      message: 'Job not found.'
    };
  }

  if (job.status !== 'Queued') {
    return {
      success: true,
      processed: false,
      message: `Job is currently ${job.status}.`
    };
  }

  try {
    await jobQueue.incrementAttempt(jobId);

    const payload = getPayload(job);

    // ========================================
    // VIDEO GENERATION
    // ========================================

    if (job.jobType === 'video') {
      const result = await processVideoJob(jobId);

      return {
        success: true,
        processed: true,
        jobId,
        type: 'video',
        result
      };
    }

    // ========================================
    // VOICE GENERATION
    // ========================================

    if (job.jobType === 'voice') {
      const result = await processVoiceJob({
        userId: job.userId,
        inputPayload: payload
      });

      if (!result || result.success === false) {
        throw new Error(
          result?.error || 'Voice generation failed.'
        );
      }

      await jobQueue.updateJob(jobId, {
        status: 'Completed',
        progress: 100,
        output: result
      });

      return {
        success: true,
        processed: true,
        jobId,
        type: 'voice',
        result
      };
    }

    // ========================================
    // LIP-SYNC
    // ========================================

    if (job.jobType === 'lipsync') {
      const {
        audioStorageKey,
        videoStorageKey,
        characterId,
        enhanceFace
      } = payload;

      if (!audioStorageKey || !videoStorageKey) {
        throw new Error(
          'Audio and video storage keys are required.'
        );
      }

      const audio = await mediaService.retrieveMedia({
        userId: job.userId,
        key: audioStorageKey
      });

      const video = await mediaService.retrieveMedia({
        userId: job.userId,
        key: videoStorageKey
      });

      if (!audio?.buffer || !video?.buffer) {
        throw new Error(
          'Unable to retrieve audio or video for lip-sync.'
        );
      }

      const result = await lipSync.synchronizeDialogue({
        audio: {
          buffer: audio.buffer,
          contentType: audio.metadata?.contentType || 'audio/wav'
        },
        video: {
          buffer: video.buffer,
          contentType: video.metadata?.contentType || 'video/mp4'
        },
        characterId,
        enhanceFace: Boolean(enhanceFace)
      });

      if (!result?.success || !Buffer.isBuffer(result.video)) {
        throw new Error(
          result?.error || 'Lip-sync processing failed.'
        );
      }

      const saved = await mediaService.saveMedia({
        userId: job.userId,
        projectId: job.projectId,
        category: 'videos',
        fileName: `lipsync-${jobId}.mp4`,
        contentType: result.contentType || 'video/mp4',
        buffer: result.video
      });

      if (!saved?.success || !saved.key) {
        throw new Error('Unable to save the lip-sync video.');
      }

      const output = {
        success: true,
        provider: result.provider || null,
        storageKey: saved.key,
        contentType: result.contentType || 'video/mp4',
        fileSize: result.video.length
      };

      await jobQueue.updateJob(jobId, {
        status: 'Completed',
        progress: 100,
        storageKey: saved.key,
        output
      });

      return {
        success: true,
        processed: true,
        jobId,
        type: 'lipsync',
        output
      };
    }

    // ========================================
    // FINAL VIDEO RENDER
    // ========================================

    if (job.jobType === 'render') {
      const result = await videoRendering.createRenderJob({
        ...payload,
        userId: job.userId,
        projectId: job.projectId
      });

      if (!result?.success || !result.taskId) {
        throw new Error(
          result?.error || 'Unable to start video rendering.'
        );
      }

      await jobQueue.updateJob(jobId, {
        status: 'Processing',
        progress: 5,
        providerTaskId: result.taskId
      });

      return {
        success: true,
        processed: true,
        jobId,
        type: 'render',
        taskId: result.taskId
      };
    }

    // ========================================
    // SCRIPT GENERATION
    // ========================================

    if (job.jobType === 'script') {
      throw new Error(
        'Script generation worker is not connected yet.'
      );
    }

    throw new Error(
      `Unsupported job type: ${job.jobType}`
    );

  } catch (error) {
    console.error(
      `[JobWorker] Job ${jobId} failed:`,
      error
    );

    try {
      await jobQueue.updateJob(jobId, {
        status: 'Failed',
        error: error.message || 'Job processing failed.'
      });
    } catch (updateError) {
      console.error(
        `[JobWorker] Could not update failed job ${jobId}:`,
        updateError
      );
    }

    return {
      success: false,
      processed: true,
      jobId,
      error: error.message || 'Job processing failed.'
    };
  }
}

// ============================================
// PROCESS JOB WITH A DEDICATED LOCK
// ============================================

async function processJob(jobId) {
  if (!jobId) {
    throw new Error('A job ID is required.');
  }

  const locked = await withLock(
    `job-${jobId}`,
    async ({ isLockLost }) => {
      const result = await processJobLocked(jobId);

      if (isLockLost()) {
        console.error(
          `[JobWorker] Lock ownership was lost while processing ${jobId}.`
        );
      }

      return result;
    }
  );

  if (!locked.acquired) {
    return {
      success: true,
      processed: false,
      jobId,
      message: 'Job is already being processed by another worker.'
    };
  }

  return locked.result;
}

// ============================================
// PROCESS NEXT QUEUED JOB
// ============================================

async function processNextJob() {
  const jobs = await jobQueue.getQueuedJobs(1);

  if (!jobs || jobs.length === 0) {
    return {
      success: true,
      processed: false,
      message: 'No queued jobs.'
    };
  }

  const job = jobs[0];

  return processJob(job.id);
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  processJob,
  processNextJob
};
