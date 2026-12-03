
'use strict';

const env = require('../../config/env');

const REQUEST_TIMEOUT_MS = 30000;
const DOWNLOAD_TIMEOUT_MS = 180000;
const MAX_OUTPUT_SIZE = 100 * 1024 * 1024;

function getBaseUrl() {
  const configuredUrl =
    env.RENDER_WORKER_URL ||
    env.VIDEO_RENDER_WORKER_URL ||
    process.env.RENDER_WORKER_URL ||
    process.env.VIDEO_RENDER_WORKER_URL ||
    '';

  const baseUrl = String(configuredUrl)
    .trim()
    .replace(/\/+$/, '');

  if (!baseUrl) {
    throw new Error(
      'RENDER_WORKER_URL is not configured.'
    );
  }

  let parsed;

  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error(
      'Render worker URL is invalid.'
    );
  }

  if (
    parsed.protocol !== 'https:' &&
    parsed.hostname !== 'localhost' &&
    parsed.hostname !== '127.0.0.1'
  ) {
    throw new Error(
      'Render worker must use HTTPS.'
    );
  }

  return baseUrl;
}

function getHeaders(includeJson = false) {
  const headers = {};

  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }

  const secret =
    env.WORKER_SECRET ||
    process.env.WORKER_SECRET ||
    '';

  if (secret) {
    headers['X-Worker-Secret'] = secret;
  }

  return headers;
}

function validateTaskId(taskId) {
  const value = String(taskId || '').trim();

  if (
    !/^[a-f0-9-]{36}$/i.test(value)
  ) {
    throw new Error(
      'A valid render worker task ID is required.'
    );
  }

  return value;
}

async function readJsonResponse(response) {
  const text = await response.text();

  let data;

  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(
      'Render worker returned an invalid JSON response.'
    );
  }

  if (!response.ok) {
    throw new Error(
      data.error ||
      data.message ||
      `Render worker request failed with HTTP ${response.status}.`
    );
  }

  if (data.success === false) {
    throw new Error(
      data.error ||
      data.message ||
      'Render worker request was unsuccessful.'
    );
  }

  return data;
}

// ============================================
// SUBMIT RENDER
// ============================================

async function submitRender(specification) {
  if (
    !specification ||
    typeof specification !== 'object' ||
    Array.isArray(specification)
  ) {
    throw new Error(
      'A valid render specification is required.'
    );
  }

  if (
    typeof specification.jobId !== 'string' ||
    !specification.jobId.trim()
  ) {
    throw new Error(
      'Original Flow job ID is required.'
    );
  }

  if (
    typeof specification.userId !== 'string' ||
    !specification.userId.trim()
  ) {
    throw new Error(
      'Render user ID is required.'
    );
  }

  const baseUrl = getBaseUrl();

  let response;

  try {
    response = await fetch(
      `${baseUrl}/renders`,
      {
        method: 'POST',
        headers: getHeaders(true),
        body: JSON.stringify(specification),
        signal: AbortSignal.timeout(
          REQUEST_TIMEOUT_MS
        )
      }
    );
  } catch (error) {
    throw new Error(
      `Could not connect to the render worker: ${error.message}`
    );
  }

  const data = await readJsonResponse(response);

  const result =
    data.task ||
    data.render ||
    data.data ||
    data;

  const taskId =
    result.taskId ||
    result.providerTaskId ||
    result.id;

  if (!taskId) {
    throw new Error(
      'Render worker did not return a task ID.'
    );
  }

  return {
    success: true,
    pending: result.pending === true,
    reused: result.reused === true,
    taskId: String(taskId),
    providerTaskId: String(taskId),
    status: result.status || 'Queued',
    provider: 'render-worker'
  };
}

// ============================================
// GET RENDER STATUS
// ============================================

async function getRenderStatus(taskId) {
  const validTaskId = validateTaskId(taskId);
  const baseUrl = getBaseUrl();

  let response;

  try {
    response = await fetch(
      `${baseUrl}/renders/${encodeURIComponent(validTaskId)}`,
      {
        method: 'GET',
        headers: getHeaders(),
        signal: AbortSignal.timeout(
          REQUEST_TIMEOUT_MS
        )
      }
    );
  } catch (error) {
    throw new Error(
      `Could not retrieve render status: ${error.message}`
    );
  }

  const data = await readJsonResponse(response);

  const result =
    data.task ||
    data.render ||
    data.data ||
    data;

  if (
    typeof result.status !== 'string' ||
    !result.status.trim()
  ) {
    throw new Error(
      'Render worker response did not include a valid task status.'
    );
  }

  return {
    success: true,
    taskId: String(
      result.taskId ||
      result.id ||
      validTaskId
    ),
    status: result.status,
    progress: result.progress,
    error: result.error || null,
    createdAt: result.createdAt || null,
    updatedAt: result.updatedAt || null,
    completedAt: result.completedAt || null
  };
}

// ============================================
// DOWNLOAD COMPLETED RENDER
// ============================================

async function downloadRenderOutput(taskId) {
  const validTaskId = validateTaskId(taskId);
  const baseUrl = getBaseUrl();

  let response;

  try {
    response = await fetch(
      `${baseUrl}/renders/${encodeURIComponent(validTaskId)}/download`,
      {
        method: 'GET',
        headers: getHeaders(),
        signal: AbortSignal.timeout(
          DOWNLOAD_TIMEOUT_MS
        )
      }
    );
  } catch (error) {
    throw new Error(
      `Could not download rendered video: ${error.message}`
    );
  }

  if (!response.ok) {
    let message =
      `Render download failed with HTTP ${response.status}.`;

    try {
      const data = await response.json();

      message =
        data.error ||
        data.message ||
        message;
    } catch {
      // Keep the original HTTP error.
    }

    throw new Error(message);
  }

  const contentType = String(
    response.headers.get('content-type') ||
    'application/octet-stream'
  )
    .split(';')[0]
    .trim()
    .toLowerCase();

  const contentLength = Number(
    response.headers.get('content-length')
  );

  if (
    Number.isFinite(contentLength) &&
    contentLength > MAX_OUTPUT_SIZE
  ) {
    throw new Error(
      'Rendered video exceeds the 100 MB limit.'
    );
  }

  if (
    contentType !== 'video/mp4' &&
    contentType !== 'application/octet-stream'
  ) {
    throw new Error(
      'Render worker did not return an MP4 video.'
    );
  }

  const arrayBuffer = await response.arrayBuffer();

  const buffer = Buffer.from(arrayBuffer);

  if (
    buffer.length === 0 ||
    buffer.length > MAX_OUTPUT_SIZE
  ) {
    throw new Error(
      'Downloaded render is empty or exceeds the 100 MB limit.'
    );
  }

  if (
    buffer.length < 12 ||
    buffer.toString('ascii', 4, 8) !== 'ftyp'
  ) {
    throw new Error(
      'Downloaded file is not a valid MP4 video.'
    );
  }

  return {
    success: true,
    buffer,
    contentType: 'video/mp4',
    size: buffer.length,
    fileName: `flow-render-${validTaskId}.mp4`
  };
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  submitRender,
  getRenderStatus,
  downloadRenderOutput
};
