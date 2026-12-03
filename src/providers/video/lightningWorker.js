
'use strict';

const env = require('../../config/env');

const BASE_URL = (env.LIGHTNING_WORKER_URL || '').replace(/\/+$/, '');

function getHeaders() {
  const headers = {
    'Content-Type': 'application/json'
  };

  if (env.WORKER_SECRET) {
    headers['X-Worker-Secret'] = env.WORKER_SECRET;
  }

  return headers;
}

async function request(url, options = {}) {
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    env.PROVIDER_TIMEOUT_MS
  );

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(
        data.error || data.message || `Lightning worker returned HTTP ${response.status}.`
      );
    }

    return data;
  } finally {
    clearTimeout(timeout);
  }
}

function normalizeTask(data) {
  const taskId =
    data.taskId ||
    data.task_id ||
    data.id;

  if (!taskId) {
    throw new Error('Lightning worker returned no task ID.');
  }

  return {
    taskId: String(taskId),
    status: data.status || 'pending',
    progress: data.progress || 0
  };
}

async function submitVideo(input) {
  if (!BASE_URL) {
    throw new Error('LIGHTNING_WORKER_URL is not configured.');
  }

  const data = await request(`${BASE_URL}/videos`, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify({
      prompt: input.prompt,
      negativePrompt: input.negativePrompt || '',
      duration: input.duration,
      aspectRatio: input.aspectRatio || '16:9',
      model: input.model,
      seed: input.seed
    })
  });

  return normalizeTask(data);
}

async function getTaskStatus(taskId) {
  if (!BASE_URL || !taskId) {
    throw new Error('Lightning worker URL and task ID are required.');
  }

  const data = await request(
    `${BASE_URL}/videos/${encodeURIComponent(taskId)}`,
    {
      method: 'GET',
      headers: getHeaders()
    }
  );

  return {
    ...data,
    status: data.status || data.state || 'pending',
    outputUrl:
      data.outputUrl ||
      data.videoUrl ||
      data.url ||
      (typeof data.output === 'string' ? data.output : null),
    videoBase64: data.videoBase64 || null,
    contentType: data.contentType || 'video/mp4'
  };
}

module.exports = {
  submitVideo,
  getTaskStatus
};
