
'use strict';

const env = require('../../config/env');

const DEFAULT_TIMEOUT_MS = 180000;

function getEndpoint() {
  const endpoint = env.LIGHTNING_WORKER_URL;

  if (!endpoint) {
    throw new Error('LIGHTNING_WORKER_URL is not configured.');
  }

  return endpoint.replace(/\/+$/, '');
}

function getHeaders() {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json'
  };

  if (env.WORKER_SECRET) {
    headers['X-Worker-Secret'] = env.WORKER_SECRET;
  }

  return headers;
}

async function readJson(response) {
  const text = await response.text();

  let data;

  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error('Lightning worker returned invalid JSON.');
  }

  if (!response.ok) {
    throw new Error(
      data.message ||
      data.error ||
      `Lightning worker failed: HTTP ${response.status}`
    );
  }

  return data;
}

function normalizeResult(data) {
  const taskId =
    data.taskId ||
    data.task_id ||
    data.id ||
    data.jobId;

  if (!taskId) {
    throw new Error('Lightning worker returned no task ID.');
  }

  return {
    success: true,
    pending: true,
    taskId: String(taskId),
    provider: 'lightning-worker',
    status: data.status || 'Processing',
    progress: Number(data.progress) || 0,
    output: data
  };
}

async function submitVideo(input = {}) {
  if (!input.prompt) {
    throw new Error('Video prompt is required.');
  }

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    Number(env.PROVIDER_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS
  );

  try {
    const response = await fetch(
      `${getEndpoint()}/videos`,
      {
        method: 'POST',
        headers: getHeaders(),
        signal: controller.signal,
        body: JSON.stringify({
          prompt: input.prompt,
          negativePrompt: input.negativePrompt || '',
          duration: input.duration,
          aspectRatio: input.aspectRatio || '16:9',
          model: input.model || null,
          seed: input.seed ?? null
        })
      }
    );

    return normalizeResult(await readJson(response));
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('Lightning video request timed out.');
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function getTaskStatus(taskId) {
  if (!taskId) {
    throw new Error('Provider task ID is required.');
  }

  const response = await fetch(
    `${getEndpoint()}/videos/${encodeURIComponent(taskId)}`,
    {
      method: 'GET',
      headers: getHeaders()
    }
  );

  const data = await readJson(response);

  return {
    success: true,
    taskId,
    status: data.status || 'Processing',
    progress: Number(data.progress) || 0,
    videoUrl: data.videoUrl || data.outputUrl || null,
    output: data
  };
}

module.exports = {
  submitVideo,
  getTaskStatus
};
