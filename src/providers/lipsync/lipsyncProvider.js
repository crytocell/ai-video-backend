
'use strict';

const env = require('../../config/env');

const DEFAULT_TIMEOUT_MS = 180000;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

function getWorkerUrl() {
  const url = env.LIPSYNC_WORKER_URL;

  if (!url) {
    throw new Error('LIPSYNC_WORKER_URL is not configured.');
  }

  return url.replace(/\/+$/, '');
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

async function readResponse(response) {
  const text = await response.text();

  let data;

  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error('Lip-sync worker returned invalid JSON.');
  }

  if (!response.ok) {
    throw new Error(
      data.message ||
      data.error ||
      `Lip-sync worker failed with HTTP ${response.status}.`
    );
  }

  return data;
}

function validateInput(input) {
  if (!Buffer.isBuffer(input.video)) {
    throw new Error('Video must be a Buffer.');
  }

  if (!Buffer.isBuffer(input.audio)) {
    throw new Error('Audio must be a Buffer.');
  }

  if (input.video.length > MAX_VIDEO_BYTES) {
    throw new Error('Video exceeds the 100 MB limit.');
  }

  if (input.audio.length > MAX_AUDIO_BYTES) {
    throw new Error('Audio exceeds the 20 MB limit.');
  }

  if (!input.characterId) {
    throw new Error('Character ID is required.');
  }
}

async function synchronize(input = {}) {
  validateInput(input);

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    Number(env.PROVIDER_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS
  );

  try {
    const response = await fetch(
      `${getWorkerUrl()}/lipsync`,
      {
        method: 'POST',
        headers: getHeaders(),
        signal: controller.signal,

        body: JSON.stringify({
          videoBase64: input.video.toString('base64'),
          videoContentType: input.videoContentType,

          audioBase64: input.audio.toString('base64'),
          audioContentType: input.audioContentType,

          characterId: input.characterId,

          options: input.options || {}
        })
      }
    );

    const data = await readResponse(response);

    if (!data.videoBase64) {
      throw new Error(
        'Lip-sync worker did not return videoBase64.'
      );
    }

    const video = Buffer.from(data.videoBase64, 'base64');

    if (!video.length || video.length > MAX_VIDEO_BYTES) {
      throw new Error('Lip-sync worker returned an invalid video size.');
    }

    return {
      success: true,
      video,
      contentType: data.contentType || 'video/mp4',
      provider: data.provider || 'lipsync-worker'
    };
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('Lip-sync worker request timed out.');
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  synchronize
};
