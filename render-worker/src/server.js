
'use strict';

const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');

const {
  createJob,
  getJob,
  updateJob
} = require('./jobStore');

const {
  renderVideo
} = require('./renderEngine');

const app = express();

const PORT = Number(process.env.PORT) || 10000;
const MAX_TOTAL_DURATION = 30;
const MAX_SCENE_DURATION = 8.5;
const MAX_SCENES = 30;

app.disable('x-powered-by');
app.use(helmet());

app.use(express.json({
  limit: '10mb'
}));

function sendJSON(res, statusCode, data) {
  return res.status(statusCode).json(data);
}

function safeCompare(provided, expected) {
  const a = Buffer.from(String(provided), 'utf8');
  const b = Buffer.from(String(expected), 'utf8');

  if (a.length !== b.length || !a.length) {
    return false;
  }

  return crypto.timingSafeEqual(a, b);
}

function requireWorkerSecret(req, res, next) {
  const expected = String(
    process.env.WORKER_SECRET || ''
  ).trim();

  if (!expected) {
    return sendJSON(res, 500, {
      success: false,
      message: 'Worker secret is not configured.'
    });
  }

  const provided = String(
    req.headers['x-worker-secret'] || ''
  ).trim();

  if (!provided || !safeCompare(provided, expected)) {
    return sendJSON(res, 401, {
      success: false,
      message: 'Worker authentication failed.'
    });
  }

  next();
}

function validateRenderPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return 'Render payload is required.';
  }

  if (!payload.userId) {
    return 'User ID is required.';
  }

  if (!Array.isArray(payload.scenes) || !payload.scenes.length) {
    return 'At least one scene is required.';
  }

  if (payload.scenes.length > MAX_SCENES) {
    return 'Too many scenes.';
  }

  const totalDuration = Number(payload.totalDuration);

  if (
    !Number.isFinite(totalDuration) ||
    totalDuration <= 0 ||
    totalDuration > MAX_TOTAL_DURATION
  ) {
    return 'Total video duration must be between 0 and 30 seconds.';
  }

  let calculatedDuration = 0;

  for (const scene of payload.scenes) {
    if (!scene || typeof scene !== 'object') {
      return 'Invalid scene information.';
    }

    const duration = Number(scene.duration);

    if (
      !Number.isFinite(duration) ||
      duration <= 0 ||
      duration > MAX_SCENE_DURATION
    ) {
      return 'Each scene must be between 0 and 8.5 seconds.';
    }

    const storageKey =
      scene.videoStorageKey ||
      scene.storageKey;

    if (!storageKey) {
      return 'Every scene must have a video storage key.';
    }

    calculatedDuration += duration;
  }

  if (calculatedDuration > MAX_TOTAL_DURATION) {
    return 'Combined scene duration cannot exceed 30 seconds.';
  }

  if (calculatedDuration > totalDuration + 0.1) {
    return 'Scene duration exceeds the requested video duration.';
  }

  return null;
}

async function executeRender(taskId, payload) {
  try {
    await updateJob(taskId, {
      status: 'Processing',
      progress: 1
    });

    const result = await renderVideo(payload, {
      onProgress: async (progress) => {
        const value = Math.max(
          1,
          Math.min(99, Number(progress) || 1)
        );

        await updateJob(taskId, {
          status: 'Processing',
          progress: value
        });
      }
    });

    if (!result || result.success === false) {
      throw new Error(
        result?.error || 'Video rendering failed.'
      );
    }

    if (!result.storageKey && !result.videoUrl) {
      throw new Error(
        'Renderer did not return a video storage key or URL.'
      );
    }

    await updateJob(taskId, {
      status: 'Completed',
      progress: 100,
      storageKey: result.storageKey || null,
      videoUrl: result.videoUrl || null,
      output: result
    });
  } catch (error) {
    console.error(
      `Render ${taskId} failed:`,
      error.message
    );

    try {
      await updateJob(taskId, {
        status: 'Failed',
        error: error.message || 'Video rendering failed.'
      });
    } catch (storeError) {
      console.error(
        'Unable to save render failure:',
        storeError.message
      );
    }
  }
}

app.get('/health', (req, res) => {
  return sendJSON(res, 200, {
    success: true,
    service: 'flow-ai-render-worker',
    status: 'running',
    ffmpegRequired: true
  });
});

app.post(
  '/renders',
  requireWorkerSecret,
  async (req, res) => {
    try {
      const validationError = validateRenderPayload(req.body);

      if (validationError) {
        return sendJSON(res, 400, {
          success: false,
          message: validationError
        });
      }

      const taskId = crypto.randomUUID();

      await createJob(taskId, req.body);

      executeRender(taskId, req.body).catch((error) => {
        console.error('Unexpected render execution error:', error.message);
      });

      return sendJSON(res, 202, {
        success: true,
        pending: true,
        taskId,
        id: taskId,
        jobId: taskId,
        renderId: taskId,
        status: 'Queued',
        progress: 0,
        provider: 'render-worker'
      });
    } catch (error) {
      console.error('Render submission failed:', error.message);

      return sendJSON(res, 500, {
        success: false,
        message: 'Unable to submit render job.'
      });
    }
  }
);

app.get(
  '/renders/:taskId',
  requireWorkerSecret,
  async (req, res) => {
    try {
      const taskId = String(req.params.taskId || '');

      if (!/^[a-f0-9-]{36}$/i.test(taskId)) {
        return sendJSON(res, 400, {
          success: false,
          message: 'Invalid render task ID.'
        });
      }

      const job = await getJob(taskId);

      if (!job) {
        return sendJSON(res, 404, {
          success: false,
          message: 'Render job not found.'
        });
      }

      return sendJSON(res, 200, {
        success: true,
        taskId: job.taskId,
        status: job.status,
        progress: job.progress,
        storageKey: job.storageKey || null,
        videoUrl: job.videoUrl || null,
        error: job.error || null,
        output: job.output || null
      });
    } catch (error) {
      console.error('Render status lookup failed:', error.message);

      return sendJSON(res, 500, {
        success: false,
        message: 'Unable to retrieve render status.'
      });
    }
  }
);

app.use((error, req, res, next) => {
  console.error('HTTP server error:', error.message);

  if (error.type === 'entity.too.large') {
    return sendJSON(res, 413, {
      success: false,
      message: 'Request payload is too large.'
    });
  }

  if (error instanceof SyntaxError && error.status === 400) {
    return sendJSON(res, 400, {
      success: false,
      message: 'Invalid JSON request.'
    });
  }

  return sendJSON(res, 500, {
    success: false,
    message: 'Internal worker error.'
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(
    `Flow AI render worker listening on port ${PORT}`
  );
});
