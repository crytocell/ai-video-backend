
'use strict';

const env = require('../../config/env');

const DEFAULT_TIMEOUT = 30000;
const MAX_VIDEO_SIZE = 100 * 1024 * 1024;

// ============================================
// CONFIGURATION
// ============================================

function getBaseUrl() {
  const url = String(env.RENDER_WORKER_URL || '').trim();

  if (!url) {
    throw new Error('RENDER_WORKER_URL is not configured.');
  }

  return url.replace(/\/+$/, '');
}

function getHeaders(json = true) {
  const headers = {};

  if (json) {
    headers['Content-Type'] = 'application/json';
    headers.Accept = 'application/json';
  }

  if (env.WORKER_SECRET) {
    headers['X-Worker-Secret'] = env.WORKER_SECRET;
  }

  return headers;
}

function getTimeout() {
  const timeout = Number(env.RENDER_TIMEOUT_MS);

  return Number.isFinite(timeout) && timeout > 0
    ? timeout
    : DEFAULT_TIMEOUT;
}

// ============================================
// RESPONSE HELPERS
// ============================================

async function readJson(response) {
  const text = await response.text();

  let data;

  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error('Render worker returned invalid JSON.');
  }

  if (!response.ok) {
    throw new Error(
      data.message ||
      data.error ||
      `Render worker request failed (${response.status}).`
    );
  }

  return data;
}

function normalizeTask(data) {
  const taskId =
    data.taskId ||
    data.id ||
    data.jobId ||
    data.renderId;

  if (!taskId) {
    throw new Error(
      'Render worker response did not include a task ID.'
    );
  }

  return {
    success: true,
    pending: true,
    taskId: String(taskId),
    providerTaskId: String(taskId),
    status: data.status || 'queued',
    progress: Number(data.progress) || 0,
    provider: data.provider || 'render-worker',
    output: data.output || null
  };
}

// ============================================
// SUBMIT RENDER
// ============================================

async function submitRender(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Render payload is required.');
  }

  const response = await fetch(
    `${getBaseUrl()}/renders`,
    {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(getTimeout())
    }
  );

  const data = await readJson(response);

  return normalizeTask(data);
}

// Compatibility alias for services using createRenderJob.
async function createRenderJob(payload) {
  return submitRender(payload);
}

// ============================================
// CHECK RENDER STATUS
// ============================================

async function getRenderStatus(taskId) {
  if (!taskId) {
    throw new Error('Render task ID is required.');
  }

  const response = await fetch(
    `${getBaseUrl()}/renders/${encodeURIComponent(taskId)}`,
    {
      method: 'GET',
      headers: getHeaders(false),
      signal: AbortSignal.timeout(getTimeout())
    }
  );

  const data = await readJson(response);

  return {
    success: data.success !== false,
    taskId: String(taskId),
    status: data.status || data.state || 'unknown',
    progress: Number(data.progress) || 0,
    error: data.error || data.message || null,
    videoUrl:
      data.videoUrl ||
      data.outputUrl ||
      data.downloadUrl ||
      data.result?.videoUrl ||
      data.result?.url ||
      null,
    output: data.output || data.result || null
  };
}

// ============================================
// DOWNLOAD COMPLETED VIDEO
// ============================================

async function downloadRenderOutput(
  downloadUrl,
  options = {}
) {
  if (!downloadUrl || typeof downloadUrl !== 'string') {
    throw new Error('A valid video download URL is required.');
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(downloadUrl);
  } catch {
    throw new Error('Invalid video download URL.');
  }

  if (parsedUrl.protocol !== 'https:') {
    throw new Error('Video download URL must use HTTPS.');
  }

  const maxBytes = Math.min(
    Number(options.maxBytes) || MAX_VIDEO_SIZE,
    MAX_VIDEO_SIZE
  );

  const response = await fetch(downloadUrl, {
    method: 'GET',
    headers: {
      Accept: 'video/mp4,video/webm,video/quicktime,*/*'
    },
    signal: AbortSignal.timeout(
      Number(options.timeout) || getTimeout()
    )
  });

  if (!response.ok) {
    throw new Error(
      `Video download failed (${response.status}).`
    );
  }

  const contentLength = Number(
    response.headers.get('content-length')
  );

  if (
    Number.isFinite(contentLength) &&
    contentLength > maxBytes
  ) {
    throw new Error('Rendered video exceeds the size limit.');
  }

  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  if (!buffer.length) {
    throw new Error('Downloaded video is empty.');
  }

  if (buffer.length > maxBytes) {
    throw new Error('Rendered video exceeds the size limit.');
  }

  const contentType =
    response.headers.get('content-type') || 'video/mp4';

  if (!contentType.startsWith('video/')) {
    throw new Error(
      'Render worker returned a file that is not a video.'
    );
  }

  return {
    success: true,
    buffer,
    contentType,
    size: buffer.length
  };
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  submitRender,
  createRenderJob,
  getRenderStatus,
  downloadRenderOutput
};
