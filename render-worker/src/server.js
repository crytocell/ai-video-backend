
'use strict';

const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const { getStore } = require('@netlify/blobs');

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
const MEDIA_STORE = 'flow-ai-media';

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

  if (!a.length || a.length !== b.length) {
    return false;
  }

  return crypto.timingSafeEqual(a, b);
}

function requireWorkerSecret(req, res, next) {
  const expected = String(
    process.env.WORKER_SECRET || ''
  ).trim();

  const provided = String(
    req.headers['x-worker-secret'] || ''
  ).trim();

  if (!expected) {
    return sendJSON(res, 500, {
      success: false,
      message: 'Worker secret is not configured.'
    });
  }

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

  if (
    !Array.isArray(payload.scenes) ||
    !payload.scenes.length ||
    payload.scenes.length > 10
  ) {
    return 'Render must contain between 1 and 10 scenes.';
  }

  const totalDuration = Number(payload.totalDuration);

  if (
    !Number.isFinite(totalDuration) ||
    totalDuration <= 0 ||
    totalDuration > 30
  ) {
    return 'Total duration must be between 0 and 30 seconds.';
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
      duration > 8.5
    ) {
      return 'Each scene must be between 0 and 8.5 seconds.';
    }

    if (!(scene.videoStorageKey || scene.storageKey)) {
      return 'Every scene requires a video storage key.';
    }

    calculatedDuration += duration;
  }

  if (
    calculatedDuration > 30 ||
    calculatedDuration > totalDuration + 0.1
  ) {
    return 'Combined scene duration exceeds the requested duration.';
  }

  return null;
}

function getMediaStore() {
  const siteID = String(
    process.env.NETLIFY_SITE_ID || ''
  ).trim();

  const token = String(
    process.env.NETLIFY_AUTH_TOKEN || ''
  ).trim();

  if (!siteID || !token) {
    throw new Error('Media storage credentials are missing.');
  }

  return getStore({
    name: MEDIA_STORE,
    siteID,
    token
  });
}

async function executeRender(taskId, payload) {
  try {
    await updateJob(taskId, {
      status: 'Processing',
      progress: 1
    });

    const result = await renderVideo(payload, {
      onProgress: async (progress) => {
        await updateJob(taskId, {
          status: 'Processing',
          progress: Math.max(1, Math.min(99, Number(progress) || 1))
        });
      }
    });

    if (
      !result ||
      result.success === false ||
      !result.storageKey
    ) {
      throw new Error(
        result?.error || 'Rendering did not produce a stored video.'
      );
    }

    await updateJob(taskId, {
      status: 'Completed',
      progress: 100,
      storageKey: result.storageKey,
      output: result
    });
  } catch (error) {
    console.error(`Render ${taskId} failed:`, error.message);

    await updateJob(taskId, {
      status: 'Failed',
      error: error.message || 'Video rendering failed.'
    }).catch((storeError) => {
      console.error('Unable to save failure:', storeError.message);
    });
  }
}

app.get('/health', (req, res) => {
  return sendJSON(res, 200, {
    success: true,
    service: 'flow-ai-render-worker',
    status: 'running'
  });
});

app.post('/renders', requireWorkerSecret, async (req, res) => {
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
      console.error('Unexpected render error:', error.message);
    });

    return sendJSON(res, 202, {
      success: true,
      pending: true,
      taskId,
      status: 'Queued',
      progress: 0,
      provider: 'render-worker'
    });
  } catch (error) {
    console.error('Submission failed:', error.message);

    return sendJSON(res, 500, {
      success: false,
      message: 'Unable to submit render job.'
    });
  }
});

app.get(
  '/renders/:taskId',
  requireWorkerSecret,
  async (req, res) => {
    try {
      const taskId = req.params.taskId;

      if (!/^[a-f0-9-]{36}$/i.test(taskId)) {
        return sendJSON(res, 400, {
          success: false,
          message: 'Invalid task ID.'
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
        error: job.error || null
      });
    } catch (error) {
      console.error('Status lookup failed:', error.message);

      return sendJSON(res, 500, {
        success: false,
        message: 'Unable to retrieve render status.'
      });
    }
  }
);

app.get(
  '/renders/:taskId/download',
  requireWorkerSecret,
  async (req, res) => {
    try {
      const taskId = req.params.taskId;

      if (!/^[a-f0-9-]{36}$/i.test(taskId)) {
        return sendJSON(res, 400, {
          success: false,
          message: 'Invalid task ID.'
        });
      }

      const job = await getJob(taskId);

      if (!job) {
        return sendJSON(res, 404, {
          success: false,
          message: 'Render job not found.'
        });
      }

      if (job.status !== 'Completed' || !job.storageKey) {
        return sendJSON(res, 409, {
          success: false,
          message: 'Rendered video is not ready.'
        });
      }

      const store = getMediaStore();

      const data = await store.get(job.storageKey, {
        type: 'arrayBuffer'
      });

      if (!data) {
        return sendJSON(res, 404, {
          success: false,
          message: 'Rendered video file not found.'
        });
      }

      const buffer = Buffer.from(data);

      res.set({
        'Content-Type': 'video/mp4',
        'Content-Length': String(buffer.length),
        'Content-Disposition': `attachment; filename="${taskId}.mp4"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff'
      });

      return res.status(200).send(buffer);
    } catch (error) {
      console.error('Video download failed:', error.message);

      return sendJSON(res, 500, {
        success: false,
        message: 'Unable to download rendered video.'
      });
    }
  }
);

app.use((error, req, res, next) => {
  console.error('HTTP error:', error.message);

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
  console.log(`Flow AI Render Worker listening on ${PORT}`);
});
