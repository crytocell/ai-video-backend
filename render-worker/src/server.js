
'use strict';

const express = require('express');
const helmet = require('helmet');
const crypto = require('crypto');
const { getStore } = require('@netlify/blobs');

const {
  createOrGetJob,
  getJob,
  updateJob,
  getRecoverableJobs,
  acquireRenderLock,
  renewRenderLock,
  releaseRenderLock
} = require('./jobStore');

const {
  renderVideo,
  validatePayload
} = require('./renderEngine');

const app = express();

const PORT = Number(process.env.PORT) || 10000;
const MEDIA_STORE = 'flow-ai-media';

const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;

const activeTasks = new Set();

const LOCK_RENEW_INTERVAL = 60 * 1000;
const RECOVERY_INTERVAL = 60 * 1000;

app.disable('x-powered-by');

app.use(helmet());

app.use(express.json({
  limit: '2mb'
}));

// ============================================
// AUTHENTICATION
// ============================================

function timingSafeStringCompare(a, b) {
  const first = Buffer.from(String(a));
  const second = Buffer.from(String(b));

  if (first.length !== second.length) {
    return false;
  }

  return crypto.timingSafeEqual(first, second);
}

function requireWorkerSecret(req, res, next) {
  const expectedSecret = String(
    process.env.WORKER_SECRET || ''
  ).trim();

  const suppliedSecret = String(
    req.headers['x-worker-secret'] || ''
  ).trim();

  if (!expectedSecret || expectedSecret.length < 32) {
    return res.status(500).json({
      success: false,
      message: 'Worker authentication is not configured.'
    });
  }

  if (
    !suppliedSecret ||
    !timingSafeStringCompare(
      suppliedSecret,
      expectedSecret
    )
  ) {
    return res.status(401).json({
      success: false,
      message: 'Unauthorized worker request.'
    });
  }

  next();
}

// ============================================
// STORAGE
// ============================================

function getMediaStore() {
  const siteID = String(
    process.env.NETLIFY_SITE_ID || ''
  ).trim();

  const token = String(
    process.env.NETLIFY_AUTH_TOKEN || ''
  ).trim();

  if (!siteID || !token) {
    throw new Error(
      'Netlify storage credentials are not configured.'
    );
  }

  return getStore({
    name: MEDIA_STORE,
    siteID,
    token
  });
}

function getSafeUserId(userId) {
  if (
    typeof userId !== 'string' ||
    !userId.trim() ||
    userId.length > 200 ||
    userId !== userId.trim() ||
    userId.includes('/') ||
    userId.includes('\\') ||
    userId.includes('\0')
  ) {
    throw new Error('Invalid render user ID.');
  }

  return userId;
}

function validateTaskId(taskId) {
  return (
    typeof taskId === 'string' &&
    /^[a-f0-9-]{36}$/i.test(taskId)
  );
}

function validateOutputStorageKey(storageKey, userId) {
  if (
    typeof storageKey !== 'string' ||
    !storageKey.trim() ||
    storageKey.startsWith('/') ||
    storageKey.includes('..') ||
    storageKey.includes('\\') ||
    storageKey.includes('\0')
  ) {
    throw new Error('Invalid render output storage key.');
  }

  const expectedPrefix = `${userId}/exports/`;

  if (!storageKey.startsWith(expectedPrefix)) {
    throw new Error(
      'Render output does not belong to the requested user.'
    );
  }

  return storageKey;
}

// ============================================
// DISTRIBUTED RENDER EXECUTION
// ============================================

async function executeRender(taskId, payload) {
  if (
    !validateTaskId(taskId) ||
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload)
  ) {
    return null;
  }

  if (activeTasks.has(taskId)) {
    return null;
  }

  activeTasks.add(taskId);

  let lockToken = null;
  let renewalTimer = null;
  let renewalPromise = null;
  let lockLost = false;

  try {
    lockToken = await acquireRenderLock(taskId);

    if (!lockToken) {
      console.log(
        `[Render ${taskId}] Another worker owns this task.`
      );

      return null;
    }

    const existingJob = await getJob(taskId);

    if (!existingJob) {
      throw new Error('Render task does not exist.');
    }

    if (
      existingJob.status === 'Completed' ||
      existingJob.status === 'Failed' ||
      existingJob.status === 'Cancelled'
    ) {
      return null;
    }

    await updateJob(taskId, {
      status: 'Processing',
      progress: 1,
      error: null
    });

    renewalTimer = setInterval(() => {
      if (renewalPromise || lockLost) {
        return;
      }

      renewalPromise = renewRenderLock(lockToken)
        .then((renewed) => {
          if (!renewed) {
            lockLost = true;

            console.error(
              `[Render ${taskId}] Lock ownership lost.`
            );
          }
        })
        .catch((error) => {
          lockLost = true;

          console.error(
            `[Render ${taskId}] Lock renewal failed:`,
            error.message
          );
        })
        .finally(() => {
          renewalPromise = null;
        });
    }, LOCK_RENEW_INTERVAL);

    if (typeof renewalTimer.unref === 'function') {
      renewalTimer.unref();
    }

    const result = await renderVideo(payload, {
      taskId,

      onProgress: async (progress) => {
        if (lockLost) {
          throw new Error(
            'Render worker lost ownership of this task.'
          );
        }

        await updateJob(taskId, {
          status: 'Processing',
          progress: Math.max(
            1,
            Math.min(99, Number(progress) || 1)
          )
        });
      }
    });

    if (renewalPromise) {
      await renewalPromise;
    }

    if (lockLost) {
      console.error(
        `[Render ${taskId}] Output discarded because lock ownership was lost.`
      );

      return null;
    }

    if (
      !result ||
      result.success !== true ||
      !result.storageKey
    ) {
      throw new Error(
        'Rendering completed without a valid output file.'
      );
    }

    await updateJob(taskId, {
      status: 'Completed',
      progress: 100,
      storageKey: result.storageKey,
      output: {
        contentType: result.contentType,
        size: result.size,
        fileName: result.fileName,
        duration: result.duration,
        aspectRatio: result.aspectRatio
      },
      error: null
    });

    console.log(
      `[Render ${taskId}] Completed successfully.`
    );

    return result;
  } catch (error) {
    console.error(
      `[Render ${taskId}]`,
      error.message
    );

    if (!lockLost && lockToken) {
      try {
        await updateJob(taskId, {
          status: 'Failed',
          error: String(
            error.message || 'Rendering failed.'
          ).slice(0, 2000)
        });
      } catch (updateError) {
        console.error(
          `[Render ${taskId}] Could not save failure status:`,
          updateError.message
        );
      }
    }

    return null;
  } finally {
    if (renewalTimer) {
      clearInterval(renewalTimer);
    }

    if (renewalPromise) {
      await renewalPromise;
    }

    if (lockToken) {
      try {
        await releaseRenderLock(lockToken);
      } catch (error) {
        console.error(
          `[Render ${taskId}] Could not release lock:`,
          error.message
        );
      }
    }

    activeTasks.delete(taskId);
  }
}

// ============================================
// JOB RECOVERY
// ============================================

async function recoverPendingRenders() {
  try {
    const jobs = await getRecoverableJobs();

    console.log(
      `[Recovery] Found ${jobs.length} unfinished render task(s).`
    );

    for (const job of jobs) {
      if (
        !job ||
        !validateTaskId(job.taskId) ||
        !job.payload
      ) {
        continue;
      }

      executeRender(
        job.taskId,
        job.payload
      ).catch((error) => {
        console.error(
          `[Recovery ${job.taskId}]`,
          error.message
        );
      });
    }
  } catch (error) {
    console.error(
      '[Recovery] Could not recover render jobs:',
      error.message
    );
  }
}

// ============================================
// HEALTH CHECK
// ============================================

app.get('/health', (req, res) => {
  res.status(200).json({
    success: true,
    service: 'flow-ai-render-worker',
    status: 'running',
    activeTasks: activeTasks.size
  });
});

// ============================================
// CREATE OR REUSE RENDER
// ============================================

app.post(
  '/renders',
  requireWorkerSecret,
  async (req, res) => {
    const payload = req.body;

    // Validate user input separately.
    // Invalid payloads receive HTTP 400.
    try {
      validatePayload(payload);

      if (
        !Array.isArray(payload.scenes) ||
        payload.scenes.length > 10
      ) {
        return res.status(400).json({
          success: false,
          message: 'A maximum of 10 scenes is allowed.'
        });
      }

      if (
        typeof payload.jobId !== 'string' ||
        !payload.jobId.trim() ||
        payload.jobId.length > 200
      ) {
        return res.status(400).json({
          success: false,
          message: 'The original Flow job ID is required.'
        });
      }

      getSafeUserId(payload.userId);
    } catch (error) {
      return res.status(400).json({
        success: false,
        message: error.message || 'Invalid render request.'
      });
    }

    // Storage and job creation errors are server errors.
    try {
      const proposedTaskId = crypto.randomUUID();

      const result = await createOrGetJob(
        proposedTaskId,
        payload
      );

      const job = result.job;
      const taskId = job.taskId;

      if (!validateTaskId(taskId)) {
        throw new Error(
          'Stored render task has an invalid ID.'
        );
      }

      // Start or resume unfinished tasks even when
      // the idempotency index already existed.
      //
      // activeTasks and the distributed lock prevent
      // duplicate execution.
      if (
        job.status === 'Queued' ||
        job.status === 'Processing'
      ) {
        executeRender(
          taskId,
          job.payload
        ).catch((error) => {
          console.error(
            `[Render ${taskId}] Unexpected error:`,
            error.message
          );
        });
      }

      return res.status(202).json({
        success: true,
        pending: (
          job.status === 'Queued' ||
          job.status === 'Processing'
        ),
        reused: !result.created,
        taskId,
        status: job.status,
        progress: Number(job.progress) || 0,
        provider: 'render-worker',
        output: job.output || null
      });
    } catch (error) {
      console.error(
        'Render request failed:',
        error.message
      );

      return res.status(500).json({
        success: false,
        message: 'The render request could not be processed.'
      });
    }
  }
);

// ============================================
// RENDER STATUS
// ============================================

app.get(
  '/renders/:taskId',
  requireWorkerSecret,
  async (req, res) => {
    try {
      const { taskId } = req.params;

      if (!validateTaskId(taskId)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid render task ID.'
        });
      }

      const job = await getJob(taskId);

      if (!job) {
        return res.status(404).json({
          success: false,
          message: 'Render task not found.'
        });
      }

      return res.status(200).json({
        success: true,
        taskId: job.taskId,
        status: job.status,
        progress: Number(job.progress) || 0,
        storageKey: job.storageKey || null,
        output: job.output || null,
        error: job.error || null,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        completedAt: job.completedAt || null
      });
    } catch (error) {
      console.error(
        'Render status error:',
        error.message
      );

      return res.status(500).json({
        success: false,
        message: 'Unable to retrieve render status.'
      });
    }
  }
);

// ============================================
// DOWNLOAD RENDERED VIDEO
// ============================================

app.get(
  '/renders/:taskId/download',
  requireWorkerSecret,
  async (req, res) => {
    try {
      const { taskId } = req.params;

      if (!validateTaskId(taskId)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid render task ID.'
        });
      }

      const job = await getJob(taskId);

      if (!job) {
        return res.status(404).json({
          success: false,
          message: 'Render task not found.'
        });
      }

      if (
        job.status !== 'Completed' ||
        !job.storageKey
      ) {
        return res.status(409).json({
          success: false,
          message: 'The rendered video is not ready.'
        });
      }

      const userId = getSafeUserId(
        String(job.payload && job.payload.userId || '')
      );

      const storageKey = validateOutputStorageKey(
        job.storageKey,
        userId
      );

      const store = getMediaStore();

      const data = await store.get(
        storageKey,
        {
          type: 'arrayBuffer'
        }
      );

      if (!data) {
        return res.status(404).json({
          success: false,
          message: 'Rendered video file was not found.'
        });
      }

      const buffer = Buffer.from(data);

      if (!buffer.length) {
        return res.status(404).json({
          success: false,
          message: 'Rendered video file is empty.'
        });
      }

      if (buffer.length > MAX_DOWNLOAD_BYTES) {
        return res.status(413).json({
          success: false,
          message: 'Rendered video exceeds the download limit.'
        });
      }

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', buffer.length);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${taskId}.mp4"`
      );
      res.setHeader('Cache-Control', 'private, no-store');

      return res.status(200).send(buffer);
    } catch (error) {
      console.error(
        'Render download error:',
        error.message
      );

      return res.status(500).json({
        success: false,
        message: 'Unable to download rendered video.'
      });
    }
  }
);

// ============================================
// ERROR HANDLER
// ============================================

app.use((error, req, res, next) => {
  console.error(
    'Render worker error:',
    error.message
  );

  if (res.headersSent) {
    return next(error);
  }

  return res.status(500).json({
    success: false,
    message: 'An internal rendering error occurred.'
  });
});

// ============================================
// START SERVER
// ============================================

const server = app.listen(
  PORT,
  '0.0.0.0',
  () => {
    console.log(
      `Flow AI Render Worker listening on port ${PORT}`
    );

    recoverPendingRenders();
  }
);

const recoveryTimer = setInterval(() => {
  recoverPendingRenders();
}, RECOVERY_INTERVAL);

if (typeof recoveryTimer.unref === 'function') {
  recoveryTimer.unref();
}

module.exports = {
  app,
  server,
  executeRender,
  recoverPendingRenders
};
