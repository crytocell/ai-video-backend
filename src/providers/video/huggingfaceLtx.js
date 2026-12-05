
'use strict';

const env = require('../../config/env');

const BASE_URL = (env.HF_VIDEO_SPACE_URL || '').replace(/\/+$/, '');

const API_NAME = 'text_to_video';

const DEFAULT_GUIDANCE_SCALE = 3.0;
const DEFAULT_STATUS_TIMEOUT_MS = 180000;

// ============================================
// HTTP
// ============================================

function getHeaders() {
  const headers = {
    'Content-Type': 'application/json'
  };

  if (env.HF_TOKEN) {
    headers.Authorization = `Bearer ${env.HF_TOKEN}`;
  }

  return headers;
}

async function request(url, options = {}, timeoutMs) {
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    timeoutMs || env.PROVIDER_TIMEOUT_MS || 180000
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

// ============================================
// VIDEO SETTINGS
// ============================================

function getDimensions(aspectRatio) {
  switch (aspectRatio) {
    case '9:16':
      return { height: 1280, width: 720 };

    case '1:1':
      return { height: 768, width: 768 };

    case '16:9':
    default:
      return { height: 720, width: 1280 };
  }
}

function getFrameCount(duration) {
  const fps = 24;
  const requestedFrames = Math.round(duration * fps);

  const alignedFrames =
    Math.round((requestedFrames - 1) / 8) * 8 + 1;

  return Math.max(9, Math.min(257, alignedFrames));
}

// ============================================
// TASK NORMALIZATION
// ============================================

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

// ============================================
// SUBMIT VIDEO
// ============================================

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

  if (
    !Number.isFinite(duration) ||
    duration < 0.3 ||
    duration > 8.5
  ) {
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

// ============================================
// SSE PARSER
// ============================================

function parseSseEvents(buffer, flush = false) {
  const events = [];

  const blocks = buffer.split(/\r?\n\r?\n/);

  const completeBlocks = flush
    ? blocks
    : blocks.slice(0, -1);

  const remaining = flush
    ? ''
    : blocks[blocks.length - 1];

  for (const block of completeBlocks) {
    if (!block.trim()) continue;

    let eventName = '';
    const dataLines = [];

    for (const line of block.split(/\r?\n/)) {
      if (!line || line.startsWith(':')) continue;

      const separator = line.indexOf(':');

      const field = separator === -1
        ? line
        : line.slice(0, separator);

      let value = separator === -1
        ? ''
        : line.slice(separator + 1);

      if (value.startsWith(' ')) {
        value = value.slice(1);
      }

      if (field === 'event') {
        eventName = value.trim();
      }

      if (field === 'data') {
        dataLines.push(value);
      }
    }

    if (!dataLines.length) continue;

    const rawData = dataLines.join('\n');

    let data;

    try {
      data = JSON.parse(rawData);
    } catch {
      data = rawData;
    }

    events.push({
      event: eventName,
      data
    });
  }

  return {
    events,
    remaining
  };
}

// ============================================
// VIDEO OUTPUT DISCOVERY
// ============================================

function findVideoFile(value, depth = 0) {
  if (!value || depth > 12) {
    return null;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findVideoFile(item, depth + 1);

      if (found) return found;
    }

    return null;
  }

  if (typeof value !== 'object') {
    return null;
  }

  const candidates = [
    value,
    value.video,
    value.output,
    value.data,
    value.result
  ];

  for (const candidate of candidates) {
    if (
      candidate &&
      typeof candidate === 'object' &&
      !Array.isArray(candidate)
    ) {
      const url = candidate.url || candidate.path;

      if (
        typeof url === 'string' &&
        /\.(mp4|webm)(\?|$)/i.test(url)
      ) {
        return candidate;
      }
    }
  }

  for (const [key, child] of Object.entries(value)) {
    if (
      ['url', 'path', 'mime_type', 'meta'].includes(key)
    ) {
      continue;
    }

    const found = findVideoFile(child, depth + 1);

    if (found) return found;
  }

  return null;
}

function normalizeOutputUrl(file) {
  if (!file) return null;

  const url = file.url || file.path;

  if (!url) return null;

  try {
    const parsed = new URL(url, `${BASE_URL}/`);

    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }

    return parsed.toString();
  } catch {
    return null;
  }
}

// ============================================
// EVENT HANDLING
// ============================================

function processStatusEvent(item) {
  const eventName = String(
    item.event || ''
  ).toLowerCase();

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

  const file = findVideoFile(item.data);

  if (
    eventName === 'complete' ||
    eventName === 'completed' ||
    eventName === 'success' ||
    file
  ) {
    if (!file) {
      throw new Error(
        'Hugging Face completed generation but returned no video file.'
      );
    }

    const outputUrl = normalizeOutputUrl(file);

    if (!outputUrl) {
      throw new Error(
        'Hugging Face returned an invalid video URL.'
      );
    }

    return {
      status: 'completed',
      progress: 100,
      outputUrl,
      contentType: file.mime_type || 'video/mp4'
    };
  }

  return null;
}

// ============================================
// CHECK TASK STATUS
// ============================================

async function getTaskStatus(taskId) {
  if (!BASE_URL || !taskId) {
    throw new Error(
      'Hugging Face endpoint and event ID are required.'
    );
  }

  const timeoutMs = Math.max(
    1000,
    Number(env.PROVIDER_TIMEOUT_MS) ||
      DEFAULT_STATUS_TIMEOUT_MS
  );

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    timeoutMs
  );

  let reader;

  try {
    const response = await fetch(
      `${BASE_URL}/gradio_api/call/${API_NAME}/${encodeURIComponent(taskId)}`,
      {
        method: 'GET',
        headers: {
          ...(env.HF_TOKEN
            ? { Authorization: `Bearer ${env.HF_TOKEN}` }
            : {}),
          Accept: 'text/event-stream'
        },
        signal: controller.signal
      }
    );

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');

      throw new Error(
        errorText ||
        `Hugging Face status request failed (${response.status}).`
      );
    }

    if (!response.body) {
      throw new Error(
        'Hugging Face returned an empty status stream.'
      );
    }

    reader = response.body.getReader();

    const decoder = new TextDecoder();

    let buffer = '';
    let latestProgress = 0;

    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        buffer += decoder.decode();

        const finalEvents = parseSseEvents(
          buffer,
          true
        );

        for (const item of finalEvents.events) {
          const result = processStatusEvent(item);

          if (result) return result;
        }

        break;
      }

      buffer += decoder.decode(value, {
        stream: true
      });

      const parsed = parseSseEvents(buffer);

      buffer = parsed.remaining;

      for (const item of parsed.events) {
        const eventName = String(
          item.event || ''
        ).toLowerCase();

        if (
          eventName === 'generating' ||
          eventName === 'heartbeat' ||
          eventName === 'estimation'
        ) {
          latestProgress = Math.min(
            95,
            latestProgress + 1
          );
        }

        const result = processStatusEvent(item);

        if (result) return result;
      }
    }

    return {
      status: 'processing',
      progress: latestProgress
    };
  } catch (error) {
    if (error.name === 'AbortError') {
      return {
        status: 'processing',
        progress: 0
      };
    }

    throw error;
  } finally {
    clearTimeout(timeout);

    if (reader) {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  submitVideo,
  getTaskStatus
};
