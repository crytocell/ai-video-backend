
'use strict';

const DEFAULT_TIMEOUT_MS = 30000;
const DOWNLOAD_TIMEOUT_MS = 300000;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

function getWorkerConfig() {
  const rawUrl = process.env.RENDER_WORKER_URL;

  if (!rawUrl) {
    throw new Error('RENDER_WORKER_URL is not configured.');
  }

  let url;

  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('RENDER_WORKER_URL is invalid.');
  }

  const isLocal =
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1';

  if (url.protocol !== 'https:' && !isLocal) {
    throw new Error('Render worker must use HTTPS.');
  }

  return {
    baseUrl: rawUrl.replace(/\/+$/, ''),
    secret: process.env.WORKER_SECRET || ''
  };
}

function createHeaders(secret, json = false) {
  const headers = {};

  if (json) {
    headers['Content-Type'] = 'application/json';
    headers.Accept = 'application/json';
  }

  if (secret) {
    headers['X-Worker-Secret'] = secret;
  }

  return headers;
}

async function request(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });

    return response;
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('Render worker request timed out.');
    }

    throw new Error(
      `Could not reach render worker: ${error.message}`
    );
  } finally {
    clearTimeout(timeout);
  }
}

// ============================================
// SUBMIT RENDER
// POST /renders
// ============================================

async function submitRender(specification) {
  if (!specification || typeof specification !== 'object') {
    throw new Error('A render specification is required.');
  }

  const config = getWorkerConfig();

  const response = await request(
    `${config.baseUrl}/renders`,
    {
      method: 'POST',
      headers: createHeaders(config.secret, true),
      body: JSON.stringify(specification)
    }
  );

  if (!response.ok) {
    const message = await response.text();

    throw new Error(
      `Render submission failed (${response.status}): ${message.slice(0, 500)}`
    );
  }

  const data = await response.json();

  if (!data.taskId) {
    throw new Error(
      'Render worker did not return a task ID.'
    );
  }

  return {
    taskId: String(data.taskId),
    status: data.status || 'Queued'
  };
}

// ============================================
// GET RENDER STATUS
// GET /renders/:id
// ============================================

async function getRenderStatus(taskId) {
  if (!taskId) {
    throw new Error('A render task ID is required.');
  }

  const config = getWorkerConfig();

  const id = encodeURIComponent(String(taskId));

  const response = await request(
    `${config.baseUrl}/renders/${id}`,
    {
      method: 'GET',
      headers: createHeaders(config.secret, false)
    }
  );

  if (!response.ok) {
    const message = await response.text();

    throw new Error(
      `Render status request failed (${response.status}): ${message.slice(0, 500)}`
    );
  }

  const data = await response.json();

  return {
    success: true,
    taskId: String(data.taskId || taskId),
    status: data.status || 'Processing',
    progress: Number(data.progress) || 0,
    storageKey: data.storageKey || null,
    error: data.error || null
  };
}

// ============================================
// DOWNLOAD COMPLETED RENDER
// GET /renders/:id/download
//
// The render worker must return the actual
// MP4 bytes, not JSON containing a URL.
// ============================================

async function downloadRenderOutput(taskId) {
  if (!taskId) {
    throw new Error('A render task ID is required.');
  }

  const config = getWorkerConfig();

  const id = encodeURIComponent(String(taskId));

  const response = await request(
    `${config.baseUrl}/renders/${id}/download`,
    {
      method: 'GET',
      headers: {
        ...createHeaders(config.secret, false),
        Accept: 'video/mp4'
      }
    },
    DOWNLOAD_TIMEOUT_MS
  );

  if (!response.ok) {
    const message = await response.text();

    throw new Error(
      `Render download failed (${response.status}): ${message.slice(0, 500)}`
    );
  }

  const contentType = (
    response.headers.get('content-type') || ''
  ).split(';')[0].trim().toLowerCase();

  if (
    contentType !== 'video/mp4' &&
    contentType !== 'application/octet-stream'
  ) {
    throw new Error(
      `Render worker returned an unsupported content type: ${contentType || 'unknown'}.`
    );
  }

  const declaredLength = Number(
    response.headers.get('content-length') || 0
  );

  if (declaredLength > MAX_VIDEO_BYTES) {
    throw new Error('Rendered video exceeds the 100 MB size limit.');
  }

  if (!response.body) {
    throw new Error('Render worker returned an empty response.');
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      totalBytes += value.byteLength;

      if (totalBytes > MAX_VIDEO_BYTES) {
        await reader.cancel();
        throw new Error(
          'Rendered video exceeds the 100 MB size limit.'
        );
      }

      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  if (!totalBytes) {
    throw new Error('Render worker returned an empty video.');
  }

  const buffer = Buffer.concat(chunks);

  // Basic MP4 container signature validation.
  if (
    buffer.length < 12 ||
    buffer.toString('ascii', 4, 8) !== 'ftyp'
  ) {
    throw new Error(
      'Downloaded file does not appear to be a valid MP4.'
    );
  }

  return {
    buffer,
    contentType: 'video/mp4',
    size: buffer.length,
    taskId: String(taskId)
  };
}

module.exports = {
  submitRender,
  getRenderStatus,
  downloadRenderOutput
};
