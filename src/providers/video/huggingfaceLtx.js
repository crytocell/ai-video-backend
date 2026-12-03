
'use strict';

const env = require('../../config/env');

const DEFAULT_TIMEOUT_MS = 180000;

function getEndpoint() {
  const endpoint = env.HF_VIDEO_SPACE_URL;

  if (!endpoint) {
    throw new Error('HF_VIDEO_SPACE_URL is not configured.');
  }

  return endpoint.replace(/\/+$/, '');
}

function getHeaders() {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json'
  };

  if (env.HF_TOKEN) {
    headers.Authorization = `Bearer ${env.HF_TOKEN}`;
  }

  return headers;
}

async function readJson(response) {
  const text = await response.text();

  let data;

  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error('Hugging Face returned an invalid response.');
  }

  if (!response.ok) {
    throw new Error(
      data.error ||
      data.message ||
      `Hugging Face request failed: HTTP ${response.status}`
    );
  }

  return data;
}

function normalizeResult(data) {
  const taskId =
    data.taskId ||
    data.task_id ||
    data.id ||
    data.event_id;

  if (!taskId) {
    throw new Error(
      'Hugging Face did not return a task ID.'
    );
  }

  return {
    success: true,
    pending: true,
    taskId: String(taskId),
    provider: 'huggingface-ltx',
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
      `${getEndpoint()}/generate`,
      {
        method: 'POST',
        headers: getHeaders(),
        signal: controller.signal,
        body: JSON.stringify({
          prompt: input.prompt,
          negative_prompt: input.negativePrompt || '',
          duration: input.duration,
          aspect_ratio: input.aspectRatio || '16:9',
          model: input.model || 'ltx-video',
          seed: input.seed
        })
      }
    );

    const data = await readJson(response);

    return normalizeResult(data);
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('Hugging Face video request timed out.');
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
    `${getEndpoint()}/status/${encodeURIComponent(taskId)}`,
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
    videoUrl: data.videoUrl || data.video_url || null,
    output: data
  };
}

module.exports = {
  submitVideo,
  getTaskStatus
};
