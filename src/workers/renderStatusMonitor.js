
'use strict';

const jobQueue = require('../services/jobQueue');
const mediaService = require('../services/mediaService');

const {
  getRenderStatus
} = require('../services/videoRendering');

const {
  downloadRenderOutput
} = require('../providers/video/renderWorker');

const TERMINAL_STATUSES = [
  'Completed',
  'Failed',
  'Cancelled'
];

function normalizeStatus(status) {
  const value = String(status || '').trim().toLowerCase();

  if ([
    'completed',
    'complete',
    'success',
    'succeeded',
    'done'
  ].includes(value)) {
    return 'Completed';
  }

  if (['failed', 'error'].includes(value)) {
    return 'Failed';
  }

  if (['cancelled', 'canceled'].includes(value)) {
    return 'Cancelled';
  }

  return 'Processing';
}

function normalizeProgress(value) {
  const progress = Number(value);

  if (!Number.isFinite(progress)) return 0;

  return Math.max(0, Math.min(99, Math.round(progress)));
}

// ============================================
// MONITOR ONE RENDER JOB
// ============================================

async function monitorRenderJob(jobId) {
  if (!jobId) {
    throw new Error('A render job ID is required.');
  }

  const job = await jobQueue.getJob(jobId);

  if (!job) {
    throw new Error('Render job was not found.');
  }

  if (String(job.jobType).toLowerCase() !== 'render') {
    throw new Error('The supplied job is not a render job.');
  }

  if (TERMINAL_STATUSES.includes(job.status)) {
    return {
      success: job.status === 'Completed',
      finished: true,
      job
    };
  }

  if (!job.providerTaskId) {
    throw new Error('Render job has no external provider task ID.');
  }

  // ----------------------------------------
  // 1. CHECK EXTERNAL RENDER STATUS
  // ----------------------------------------

  const providerResult = await getRenderStatus(
    job.providerTaskId
  );

  if (!providerResult || providerResult.success === false) {
    throw new Error(
      providerResult?.error ||
      'Could not retrieve render status.'
    );
  }

  const status = normalizeStatus(providerResult.status);

  // ----------------------------------------
  // 2. HANDLE PROVIDER FAILURE
  // ----------------------------------------

  if (status === 'Failed') {
    await jobQueue.updateJob(jobId, {
      status: 'Failed',
      progress: 0,
      error: providerResult.error ||
        'External video rendering failed.',
      output: {
        providerTaskId: job.providerTaskId,
        providerStatus: providerResult.status
      }
    });

    return {
      success: false,
      finished: true,
      job: await jobQueue.getJob(jobId)
    };
  }

  // ----------------------------------------
  // 3. HANDLE PROVIDER CANCELLATION
  // ----------------------------------------

  if (status === 'Cancelled') {
    await jobQueue.updateJob(jobId, {
      status: 'Cancelled',
      error: 'External video rendering was cancelled.',
      output: {
        providerTaskId: job.providerTaskId,
        providerStatus: providerResult.status
      }
    });

    return {
      success: false,
      finished: true,
      job: await jobQueue.getJob(jobId)
    };
  }

  // ----------------------------------------
  // 4. PROVIDER STILL RENDERING
  // ----------------------------------------

  if (status !== 'Completed') {
    const progress = normalizeProgress(
      providerResult.progress
    );

    await jobQueue.updateJob(jobId, {
      status: 'Processing',
      progress,
      error: '',
      output: {
        providerTaskId: job.providerTaskId,
        providerStatus: providerResult.status || 'Processing',
        progress
      }
    });

    return {
      success: true,
      finished: false,
      progress,
      job: await jobQueue.getJob(jobId)
    };
  }

  // ----------------------------------------
  // 5. DOWNLOAD COMPLETED MP4
  // ----------------------------------------

  await jobQueue.updateJob(jobId, {
    status: 'Processing',
    progress: 99,
    error: '',
    output: {
      providerTaskId: job.providerTaskId,
      providerStatus: 'Completed',
      transferStatus: 'Downloading'
    }
  });

  const downloaded = await downloadRenderOutput(
    job.providerTaskId
  );

  if (
    !downloaded ||
    !Buffer.isBuffer(downloaded.buffer) ||
    downloaded.buffer.length === 0
  ) {
    throw new Error(
      'Render worker did not return a valid MP4 file.'
    );
  }

  // ----------------------------------------
  // 6. SAVE MP4 INTO FLOW MEDIA STORAGE
  // ----------------------------------------

  const saved = await mediaService.saveMedia({
    userId: job.userId,
    projectId: job.projectId,
    category: 'videos',
    fileName: `${job.id}-final.mp4`,
    contentType: 'video/mp4',
    buffer: downloaded.buffer
  });

  if (!saved?.success || !saved.key) {
    throw new Error(
      'The completed MP4 could not be saved to Flow media storage.'
    );
  }

  // ----------------------------------------
  // 7. MARK JOB COMPLETED
  // ----------------------------------------

  const output = {
    provider: 'render-worker',
    providerTaskId: job.providerTaskId,
    storageKey: saved.key,
    contentType: 'video/mp4',
    fileSize: downloaded.buffer.length,
    transferStatus: 'Completed',
    completedAt: new Date().toISOString()
  };

  await jobQueue.updateJob(jobId, {
    status: 'Completed',
    progress: 100,
    storageKey: saved.key,
    output,
    error: ''
  });

  console.log(
    `[RenderMonitor] Render completed and saved: ${jobId}`
  );

  return {
    success: true,
    finished: true,
    storageKey: saved.key,
    job: await jobQueue.getJob(jobId)
  };
}

module.exports = {
  monitorRenderJob
};
