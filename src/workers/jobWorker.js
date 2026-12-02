
'use strict';

const jobQueue = require('../services/jobQueue');
const { processVideoJob } = require('../services/videoGeneration');
const { processVoiceJob } = require('./voiceJobProcessor');

const TERMINAL_STATUSES = [
  'Completed',
  'Failed',
  'Cancelled'
];

function parsePayload(payload) {
  if (!payload) return {};

  if (typeof payload === 'object') {
    return payload;
  }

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
    error?.message ||
    'The background job failed unexpectedly.';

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

// ============================================
// PROCESS ONE JOB
// ============================================

async function processJob(jobId) {
  if (!jobId) {
    throw new Error('A job ID is required.');
  }

  let job;

  try {
    job = await jobQueue.getJob(jobId);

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
        message: 'This job is already marked as Processing.',
        job
      };
    }

    if (job.status !== 'Queued') {
      return {
        success: false,
        skipped: true,
        message: `Job cannot be processed from status: ${job.status}`,
        job
      };
    }

    // Increment attempt and mark the job Processing.
    await jobQueue.incrementAttempt(jobId);

    const payload = parsePayload(job.payload);
    const type = getJobType(job);

    console.log(
      `[JobWorker] Starting ${type} job ${jobId}`
    );

    // ----------------------------------------
    // VIDEO
    // Video service owns its lifecycle.
    // ----------------------------------------

    if (type === 'video') {
      await processVideoJob(jobId);

      const latest = await getLatestJob(jobId);

      return {
        success: latest?.status === 'Completed',
        job: latest
      };
    }

    // ----------------------------------------
    // VOICE
    // Voice processor generates and saves audio.
    // Queue worker owns completion status.
    // ----------------------------------------

    if (type === 'voice') {
      const result = await processVoiceJob({
        userId: job.userId,
        inputPayload: payload
      });

      if (!result || result.success !== true) {
        throw new Error(
          result?.error || 'Voice generation did not complete.'
        );
      }

      const assets = Array.isArray(result.audioAssets)
        ? result.audioAssets
        : [];

      if (!assets.length) {
        throw new Error(
          'Voice generation completed without producing audio assets.'
        );
      }

      const firstAsset = assets[0];

      await jobQueue.updateJob(jobId, {
        status: 'Completed',
        progress: 100,
        storageKey: firstAsset.storageKey || '',
        output: result,
        error: ''
      });

      const latest = await getLatestJob(jobId);

      console.log(
        `[JobWorker] Voice job completed: ${jobId}`
      );

      return {
        success: true,
        job: latest,
        result
      };
    }

    // ----------------------------------------
    // LIP-SYNC
    // Processor contract not yet verified.
    // ----------------------------------------

    if (type === 'lipsync') {
      throw new Error(
        'Lip-sync processor is not connected to the job worker yet.'
      );
    }

    // ----------------------------------------
    // FINAL VIDEO RENDER
    // Processor contract not yet verified.
    // ----------------------------------------

    if (type === 'render') {
      throw new Error(
        'Video rendering processor is not connected to the job worker yet.'
      );
    }

    // ----------------------------------------
    // SCRIPT
    // Text-generation worker is not yet connected.
    // ----------------------------------------

    if (type === 'script') {
      throw new Error(
        'Script-generation worker is not connected yet.'
      );
    }

    throw new Error(`Unsupported job type: ${type}`);

  } catch (error) {
    console.error(
      `[JobWorker] Job failed: ${jobId}`,
      error
    );

    const latest = await getLatestJob(jobId).catch(() => null);

    // Do not overwrite a successful or cancelled job.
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
// One job per invocation.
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
  processNextJob
};
