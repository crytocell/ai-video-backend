
'use strict';

const env = require('../../config/env');

const BASE_URL = (env.HF_VIDEO_SPACE_URL || '').replace(/\/+$/, '');

function getHeaders() {
  const headers = {
    'Content-Type': 'application/json'
  };

  if (env.HF_TOKEN) {
    headers.Authorization = `Bearer ${env.HF_TOKEN}`;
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
        data.error || data.message || `Video provider returned HTTP ${response.status}.`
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
    data.id ||
    data.event_id;

  if (!taskId) {
    throw new Error('Hugging Face provider returned no task ID.');
  }

  return {
    taskId: String(taskId),
    status: data.status || 'pending',
    progress: data.progress || 0
  };
}

async function submitVideo(input) {
  if (!BASE_URL) {
    throw new Error('HF_VIDEO_SPACE_URL is not configured.');
  }

  const data = await request(`${BASE_URL}/generate`, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify({
      prompt: input.prompt,
      negative_prompt: input.negativePrompt || '',
      duration: input.duration,
      aspect_ratio: input.aspectRatio || '16:9',
      model: input.model || 'ltx-video',
      seed: input.seed
    })
  });

  return normalizeTask(data);
}

async function getTaskStatus(taskId) {
  if (!BASE_URL || !taskId) {
    throw new Error('Hugging Face endpoint and task ID are required.');
  }

  const data = await request(
    `${BASE_URL}/status/${encodeURIComponent(taskId)}`,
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
