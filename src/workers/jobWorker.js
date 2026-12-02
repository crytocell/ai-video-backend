
const jobQueue = require('../services/jobQueue');
const mediaService = require('../services/mediaService');
const voiceGeneration = require('../services/voiceGeneration');
const lipSync = require('../services/lipSync');
const videoRendering = require('../services/videoRendering');

const { processVideoJob } = require('../services/videoGeneration');

async function processVideo(job) {
  if (typeof processVideoJob !== 'function') {
    throw new Error('Video generation processor is unavailable.');
  }

  // The video-generation service manages its own provider task.
  return processVideoJob(job.id);
}

async function processVoice(job) {
  const payload = job.payload || {};

  const result = await voiceGeneration.generateSpeech({
    text: payload.text,
    characterId: payload.characterId,
    language: payload.language,
    accent: payload.accent,
    voiceModel: payload.voiceModel,
    settings: payload.settings
  }, {
    provider: payload.provider || 'piper'
  });

  const saved = await mediaService.saveAudio({
    userId: job.userId,
    fileName: `${job.id}.wav`,
    contentType: result.contentType,
    buffer: result.audio
  });

  return {
    storageKey: saved.key,
    provider: result.provider,
    contentType: result.contentType
  };
}

async function processLipSync(job) {
  const payload = job.payload || {};

  const audio = await mediaService.retrieveMedia({
    userId: job.userId,
    key: payload.audioStorageKey
  });

  const video = await mediaService.retrieveMedia({
    userId: job.userId,
    key: payload.videoStorageKey
  });

  const audioResult = await lipSync.synchronizeDialogue({
    audio: {
      buffer: audio.buffer,
      contentType: audio.metadata.contentType || payload.audioContentType
    },
    video: {
      buffer: video.buffer,
      contentType: video.metadata.contentType || payload.videoContentType
    },
    characterId: payload.characterId,
    enhanceFace: payload.enhanceFace
  });

  const saved = await mediaService.saveMedia({
    userId: job.userId,
    category: 'videos',
    fileName: `${job.id}-lipsync.mp4`,
    contentType: audioResult.contentType,
    buffer: audioResult.video
  });

  return {
    storageKey: saved.key,
    provider: audioResult.provider,
    contentType: audioResult.contentType
  };
}

async function processRender(job) {
  const payload = job.payload || {};

  const result = await videoRendering.createRenderJob({
    ...payload,
    userId: job.userId,
    projectId: job.projectId
  });

  return {
    externalTaskId: result.taskId,
    provider: 'render-worker',
    status: 'Processing',
    totalDuration: result.totalDuration
  };
}

async function dispatchJob(job) {
  switch (job.jobType) {
    case 'video':
      return processVideo(job);

    case 'voice':
      return processVoice(job);

    case 'lipsync':
      return processLipSync(job);

    case 'render':
      return processRender(job);

    case 'script': {
      const error = new Error(
        'Script generation is not connected to a text provider yet.'
      );
      error.statusCode = 503;
      throw error;
    }

    default:
      throw new Error(`Unsupported job type: ${job.jobType}`);
  }
}

async function processJob(jobId) {
  const job = await jobQueue.getJob(jobId);

  if (!job) {
    const error = new Error('Generation job was not found.');
    error.statusCode = 404;
    throw error;
  }

  if (job.status !== 'Queued') {
    return {
      success: false,
      skipped: true,
      reason: `Job is currently ${job.status}.`
    };
  }

  await jobQueue.incrementAttempt(job.id);

  try {
    const result = await dispatchJob(job);

    // Video generation may already update its own job record.
    if (job.jobType === 'video') {
      return {
        success: true,
        jobId: job.id,
        result: result || null
      };
    }

    if (job.jobType === 'render') {
      await jobQueue.updateJob(job.id, {
        status: 'Processing',
        provider: result.provider,
        providerTaskId: result.externalTaskId,
        progress: 5,
        output: result
      });

      return {
        success: true,
        jobId: job.id,
        result
      };
    }

    await jobQueue.updateJob(job.id, {
      status: 'Completed',
      progress: 100,
      provider: result.provider,
      storageKey: result.storageKey,
      output: result
    });

    return {
      success: true,
      jobId: job.id,
      result
    };
  } catch (error) {
    try {
      const latest = await jobQueue.getJob(job.id);

      if (latest && latest.status !== 'Cancelled') {
        await jobQueue.updateJob(job.id, {
          status: 'Failed',
          error: error.message || 'Job processing failed.'
        });
      }
    } catch (updateError) {
      console.error('Could not update failed job:', updateError.message);
    }

    throw error;
  }
}

async function processQueue(options = {}) {
  const limit = Math.min(
    10,
    Math.max(1, Number(options.limit) || 3)
  );

  const jobs = await jobQueue.getQueuedJobs(limit);
  const results = [];

  for (const job of jobs) {
    try {
      const result = await processJob(job.id);
      results.push(result);
    } catch (error) {
      results.push({
        success: false,
        jobId: job.id,
        error: error.message
      });
    }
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
