
'use strict';

const jobQueue = require('../services/jobQueue');
const mediaService = require('../services/mediaService');

const { processVideoJob } = require('../services/videoGeneration');
const { processVoiceJob } = require('./voiceJobProcessor');

const { synchronizeDialogue } = require('../services/lipSync');
const { createRenderJob } = require('../services/videoRendering');

const DEFAULT_BATCH_SIZE = 5;

function requiredString(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field} is required.`);
  }

  return value.trim();
}

function safeFileName(value) {
  return String(value || 'generated')
    .replace(/[^a-z0-9_-]/gi, '-')
    .replace(/-+/g, '-')
    .slice(0, 60);
}

function getPayload(job) {
  if (!job.payload || typeof job.payload !== 'object') {
    throw new Error('Job input payload is missing or invalid.');
  }

  return job.payload;
}

async function processVoice(job) {
  const result = await processVoiceJob({
    userId: job.userId,
    inputPayload: job.payload
  });

  if (!result || !result.success || !Array.isArray(result.audioAssets)) {
    throw new Error('Voice generation did not return valid audio assets.');
  }

  if (!result.audioAssets.length) {
    throw new Error('Voice generation returned no audio assets.');
  }

  const firstAsset = result.audioAssets[0].asset || {};

  return {
    provider: 'piper',
    model: job.model || 'piper',
    storageKey: firstAsset.key || firstAsset.storageKey || null,
    output: result
  };
}

async function processLipSync(job) {
  const payload = getPayload(job);

  const videoStorageKey = requiredString(
    payload.videoStorageKey,
    'Video storage key'
  );

  const audioStorageKey = requiredString(
    payload.audioStorageKey,
    'Audio storage key'
  );

  const videoResult = await mediaService.retrieveMedia({
    userId: job.userId,
    storageKey: videoStorageKey
  });

  const audioResult = await mediaService.retrieveMedia({
    userId: job.userId,
    storageKey: audioStorageKey
  });

  if (!videoResult || !videoResult.buffer) {
    throw new Error('Source video could not be retrieved.');
  }

  if (!audioResult || !audioResult.buffer) {
    throw new Error('Source audio could not be retrieved.');
  }

  const synced = await synchronizeDialogue({
    video: videoResult.buffer,
    audio: audioResult.buffer,
    characterId: payload.characterId || null,
    enhanceFace: payload.enhanceFace === true,
    videoContentType:
      videoResult.metadata?.contentType || 'video/mp4',
    audioContentType:
      audioResult.metadata?.contentType || 'audio/wav'
  });

  if (!synced || !synced.success || !Buffer.isBuffer(synced.video)) {
    throw new Error('Lip-sync provider did not return a valid video.');
  }

  const saved = await mediaService.saveMedia({
    userId: job.userId,
    projectId: job.projectId,
    category: 'videos',
    fileName: `lipsync-${safeFileName(job.id)}.mp4`,
    contentType: synced.contentType || 'video/mp4',
    buffer: synced.video
  });

  if (!saved || !saved.success) {
    throw new Error('Unable to save the lip-sync video.');
  }

  return {
    provider: synced.provider || job.provider || 'lipsync',
    storageKey: saved.key,
    output: {
      success: true,
      videoStorageKey: saved.key,
      contentType: saved.contentType || 'video/mp4',
      characterId: synced.characterId || payload.characterId || null
    }
  };
}

async function processRender(job) {
  const payload = getPayload(job);

  const result = await createRenderJob({
    ...payload,
    userId: job.userId,
    projectId: job.projectId
  });

  if (!result || !result.success || !result.taskId) {
    throw new Error('Render worker did not return a valid task ID.');
  }

  // Rendering is asynchronous. The job remains Processing until
  // a separate status-checking process confirms completion.
  return {
    asynchronous: true,
    provider: job.provider || 'render-worker',
    providerTaskId: result.taskId,
    output: {
      success: true,
      status: result.status || 'Processing',
      taskId: result.taskId,
      projectId: result.projectId || job.projectId,
      totalDuration: result.totalDuration || null,
      format: result.format || payload.format || 'mp4',
      aspectRatio: result.aspectRatio || payload.aspectRatio || '16:9'
    }
  };
}

async function processScript(job) {
  throw new Error(
    'Script generation provider is not connected yet. ' +
    'The job cannot be completed until a text-generation worker is configured.'
  );
}

async function dispatchJob(job) {
  switch (job.jobType) {
    case 'video':
      return {
        delegated: true,
        result: await processVideoJob(job.id)
      };

    case 'voice':
      return processVoice(job);

    case 'lipsync':
      return processLipSync(job);

    case 'render':
      return processRender(job);

    case 'script':
      return processScript(job);

    default:
      throw new Error(`Unsupported job type: ${job.jobType}`);
  }
}

async function processJob(jobId) {
  requiredString(jobId, 'Job ID');

  const existingJob = await jobQueue.getJob(jobId);

  if (!existingJob) {
    throw new Error('Generation job was not found.');
  }

  if (existingJob.status !== 'Queued') {
    return {
      success: false,
      skipped: true,
      reason: `Job status is ${existingJob.status}.`,
      job: existingJob
    };
  }

  const job = await jobQueue.incrementAttempt(jobId);

  try {
    await jobQueue.updateJob(job.id, {
      progress: 5
    });

    const result = await dispatchJob(job);

    // Video generation owns its own job lifecycle.
    if (result && result.delegated) {
      const latest = await jobQueue.getJob(job.id);

      return {
        success: latest?.status === 'Completed',
        job: latest,
        result: result.result
      };
    }

    // Render submission is not final render completion.
    if (result && result.asynchronous) {
      const updated = await jobQueue.updateJob(job.id, {
        provider: result.provider,
        providerTaskId: result.providerTaskId,
        progress: 10,
        output: result.output
      });

      return {
        success: true,
        asynchronous: true,
        job: updated
      };
    }

    const updated = await jobQueue.updateJob(job.id, {
      status: 'Completed',
      progress: 100,
      provider: result.provider || job.provider || 'Unknown',
      model: result.model || job.model || 'Unknown',
      storageKey: result.storageKey || '',
      output: result.output || {}
    });

    return {
      success: true,
      job: updated
    };
  } catch (error) {
    const message = error?.message || 'Generation job failed.';

    try {
      await jobQueue.updateJob(job.id, {
        status: 'Failed',
        error: message
      });
    } catch (updateError) {
      // Preserve the original processing error.
    }

    return {
      success: false,
      jobId: job.id,
      error: message
    };
  }
}

async function processQueue(options = {}) {
  const limit = Math.min(
    100,
    Math.max(
      1,
      Number(options.limit) || DEFAULT_BATCH_SIZE
    )
  );

  const jobs = await jobQueue.getQueuedJobs(limit);

  const results = [];

  // Process sequentially to avoid overwhelming shared GPU and
  // voice workers.
  for (const job of jobs) {
    const result = await processJob(job.id);

    results.push({
      jobId: job.id,
      jobType: job.jobType,
      ...result
    });
  }

  return {
    success: true,
    processed: results.length,
    results
  };
}

module.exports = {
  processJob,
  processQueue
};
