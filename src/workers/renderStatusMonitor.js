
'use strict';

const jobQueue = require('../services/jobQueue');
const { getRenderStatus } = require('../services/videoRendering');

const TERMINAL_STATUSES = [
  'Completed',
  'Failed',
  'Cancelled'
];

function normalizeStatus(status) {
  const value = String(status || '').trim().toLowerCase();

  if (['completed', 'complete', 'success', 'succeeded', 'done'].includes(value)) {
    return 'Completed';
  }

  if (['failed', 'error'].includes(value)) {
    return 'Failed';
  }

  if (['cancelled', 'canceled'].includes(value)) {
    return 'Cancelled';
  }

  if (['queued', 'pending', 'submitted'].includes(value)) {
    return 'Queued';
  }

  return 'Processing';
}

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

  const providerResult = await getRenderStatus(
    job.providerTaskId
  );

  if (!providerResult || providerResult.success === false) {
    throw new Error(
      providerResult?.error || 'Could not retrieve render status.'
    );
  }

  const providerStatus = normalizeStatus(
    providerResult.status
  );

  const progress = Math.max(
    0,
    Math.min(100, Number(providerResult.progress) || 0)
  );

  // Provider reports a failure.
  if (providerStatus === 'Failed') {
    await jobQueue.updateJob(jobId, {
      status: 'Failed',
      progress,
      error: providerResult.error || 'External video rendering failed.',
      output: {
        providerStatus: providerResult.status,
        providerTaskId: job.providerTaskId
      }
    });

    return {
      success: false,
      finished: true,
      message: 'The external render failed.',
      job: await jobQueue.getJob(jobId)
    };
  }

  // Provider reports cancellation.
  if (providerStatus === 'Cancelled') {
    await jobQueue.updateJob(jobId, {
      status: 'Cancelled',
      error: providerResult.error || 'External render was cancelled.'
    });

    return {
      success: false,
      finished: true,
      message: 'The external render was cancelled.',
      job: await jobQueue.getJob(jobId)
    };
  }

  // Provider has finished rendering, but the file still
  // needs to be transferred into Flow's media storage.
  if (providerStatus === 'Completed') {
    if (!providerResult.storageKey) {
      await jobQueue.updateJob(jobId, {
        status: 'Processing',
        progress: 99,
        output: {
          providerStatus: 'Completed',
          providerTaskId: job.providerTaskId,
          transferStatus: 'WaitingForProviderStorageKey'
        },
        error: ''
      });

      return {
        success: false,
        finished: false,
        transferPending: true,
        message: 'Provider finished rendering but has not supplied an output storage key.'
      };
    }

    await jobQueue.updateJob(jobId, {
      status: 'Processing',
      progress: 99,
      output: {
        providerStatus: 'Completed',
        providerTaskId: job.providerTaskId,
        providerStorageKey: providerResult.storageKey,
        transferStatus: 'Pending'
      },
      error: ''
    });

    return {
      success: true,
      finished: false,
      transferPending: true,
      message: 'Rendering finished. The MP4 still needs to be transferred into Flow media storage.',
      providerStorageKey: providerResult.storageKey,
      job: await jobQueue.getJob(jobId)
    };
  }

  // Provider is still queued or processing.
  await jobQueue.updateJob(jobId, {
    status: 'Processing',
    progress,
    output: {
      providerStatus: providerResult.status || 'Processing',
      providerTaskId: job.providerTaskId
    },
    error: ''
  });

  return {
    success: true,
    finished: false,
    progress,
    providerStatus: providerResult.status || 'Processing',
    job: await jobQueue.getJob(jobId)
  };
}

module.exports = {
  monitorRenderJob
};
