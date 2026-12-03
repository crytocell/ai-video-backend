
'use strict';

const env = require('../../config/env');

const BASE_URL = (env.HF_VIDEO_SPACE_URL || '').replace(/\/+$/, '');

const API_NAME = 'text_to_video';

const DEFAULT_GUIDANCE_SCALE = 3.0;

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
    env.PROVIDER_TIMEOUT_MS || 180000
  );

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');

      throw new Error(
        errorText ||
        `Hugging Face returned HTTP ${response.status}.`
      );
    }

    return response;
  } finally {
    clearTimeout(timeout);
  }
}

function getDimensions(aspectRatio) {
  switch (aspectRatio) {
    case '9:16':
      return {
        height: 1280,
        width: 720
      };

    case '1:1':
      return {
        height: 768,
        width: 768
      };

    case '16:9':
    default:
      return {
        height: 720,
        width: 1280
      };
  }
}

function getFrameCount(duration) {
  const fps = 24;

  const requestedFrames = Math.round(duration * fps);

  // LTX frame counts use the 8n + 1 pattern.
  const alignedFrames =
    Math.round((requestedFrames - 1) / 8) * 8 + 1;

  return Math.max(9, Math.min(257, alignedFrames));
}

function normalizeTask(data) {
  const taskId =
    data.event_id ||
    data.eventId ||
    data.taskId ||
    data.task_id ||
    data.id;

  if (!taskId) {
    throw new Error(
      'Hugging Face did not return a Gradio event ID.'
    );
  }

  return {
    taskId: String(taskId),
    status: 'pending',
    progress: 0
  };
}

async function submitVideo(input) {
  if (!BASE_URL) {
    throw new Error(
      'HF_VIDEO_SPACE_URL is not configured.'
    );
  }

  if (!input || !input.prompt || !String(input.prompt).trim()) {
    throw new Error('A video prompt is required.');
  }

  const duration = Number(input.duration || 5);

  if (!Number.isFinite(duration) || duration < 0.3 || duration > 8.5) {
    throw new Error(
      'Video duration must be between 0.3 and 8.5 seconds.'
    );
  }

  const dimensions = getDimensions(
    input.aspectRatio || '16:9'
  );

  const seedProvided =
    input.seed !== undefined &&
    input.seed !== null &&
    Number.isInteger(Number(input.seed));

  const payload = {
    data: [
      String(input.prompt).trim(),
      input.negativePrompt || '',
      '',
      '',
      dimensions.height,
      dimensions.width,
      'text-to-video',
      duration,
      getFrameCount(duration),
      seedProvided ? Number(input.seed) : 0,
      !seedProvided,
      DEFAULT_GUIDANCE_SCALE,
      true
    ]
  };

  const response = await request(
    `${BASE_URL}/gradio_api/call/${API_NAME}`,
    {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(payload)
    }
  );

  const data = await response.json();

  return normalizeTask(data);
}

function parseSseEvents(buffer) {
  const events = [];
  const blocks = buffer.split(/\r?\n\r?\n/);

  for (let i = 0; i < blocks.length - 1; i++) {
    const block = blocks[i];

    const eventMatch = block.match(/^event:\s*(.+)$/m);
    const dataMatch = block.match(/^data:\s*(.+)$/m);

    if (!dataMatch) {
      continue;
    }

    let data;

    try {
      data = JSON.parse(dataMatch[1]);
    } catch {
      data = dataMatch[1];
    }

    events.push({
      event: eventMatch ? eventMatch[1].trim() : '',
      data
    });
  }

  return {
    events,
    remaining: blocks[blocks.length - 1]
  };
}

function findVideoFile(value) {
  if (!value) {
    return null;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findVideoFile(item);

      if (found) {
        return found;
      }
    }

    return null;
  }

  if (typeof value !== 'object') {
    return null;
  }

  if (
    typeof value.url === 'string' &&
    /\.(mp4|webm)(\?|$)/i.test(value.url)
  ) {
    return value;
  }

  if (
    typeof value.path === 'string' &&
    /\.(mp4|webm)(\?|$)/i.test(value.path)
  ) {
    return value;
  }

  if (value.video) {
    const found = findVideoFile(value.video);

    if (found) {
      return found;
    }
  }

  if (value.output) {
    const found = findVideoFile(value.output);

    if (found) {
      return found;
    }
  }

  return null;
}

function normalizeOutputUrl(file) {
  if (!file) {
    return null;
  }

  const url = file.url || file.path;

  if (!url) {
    return null;
  }

  try {
    return new URL(url, `${BASE_URL}/`).toString();
  } catch {
    return null;
  }
}

async function getTaskStatus(taskId) {
  if (!BASE_URL || !taskId) {
    throw new Error(
      'Hugging Face endpoint and event ID are required.'
    );
  }

  const response = await request(
    `${BASE_URL}/gradio_api/call/${API_NAME}/${encodeURIComponent(taskId)}`,
    {
      method: 'GET',
      headers: {
        ...(env.HF_TOKEN
          ? { Authorization: `Bearer ${env.HF_TOKEN}` }
          : {}),
        Accept: 'text/event-stream'
      }
    }
  );

  if (!response.body) {
    throw new Error(
      'Hugging Face returned an empty status stream.'
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  let buffer = '';
  let latestProgress = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });

      const parsed = parseSseEvents(buffer);

      buffer = parsed.remaining;

      for (const item of parsed.events) {
        const eventName = item.event.toLowerCase();

        if (
          eventName === 'generating' ||
          eventName === 'heartbeat'
        ) {
          latestProgress = Math.min(
            95,
            latestProgress + 1
          );
        }

        if (
          eventName === 'error' ||
          eventName === 'failed'
        ) {
          throw new Error(
            typeof item.data === 'string'
              ? item.data
              : JSON.stringify(item.data)
          );
        }

        if (
          eventName === 'complete' ||
          eventName === 'completed'
        ) {
          const file = findVideoFile(item.data);
          const outputUrl = normalizeOutputUrl(file);

          if (!outputUrl) {
            throw new Error(
              'Hugging Face completed generation but returned no video URL.'
            );
          }

          return {
            status: 'completed',
            progress: 100,
            outputUrl,
            contentType: file.mime_type || 'video/mp4'
          };
        }

        // Some Gradio versions send the final result
        // without a named complete event.
        const file = findVideoFile(item.data);

        if (file) {
          const outputUrl = normalizeOutputUrl(file);

          if (outputUrl) {
            return {
              status: 'completed',
              progress: 100,
              outputUrl,
              contentType: file.mime_type || 'video/mp4'
            };
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  return {
    status: 'processing',
    progress: latestProgress
  };
}

module.exports = {
  submitVideo,
  getTaskStatus
};
