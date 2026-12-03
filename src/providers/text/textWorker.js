
'use strict';

const env = require('../../config/env');

const DEFAULT_TIMEOUT = 120000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_LENGTH = 50000;

// ============================================
// WORKER CONFIGURATION
// ============================================

function getWorkerUrl() {
  const configuredUrl = String(
    env.TEXT_WORKER_URL || ''
  ).trim();

  if (!configuredUrl) {
    throw new Error(
      'Text generation worker is not configured.'
    );
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(configuredUrl);
  } catch {
    throw new Error(
      'Text worker URL is invalid.'
    );
  }

  const isLocalhost = [
    'localhost',
    '127.0.0.1',
    '::1'
  ].includes(parsedUrl.hostname);

  if (
    parsedUrl.protocol !== 'https:' &&
    !(isLocalhost && parsedUrl.protocol === 'http:')
  ) {
    throw new Error(
      'Text worker must use HTTPS. HTTP is only allowed for localhost.'
    );
  }

  return parsedUrl.toString();
}

function getTimeout() {
  const configured = Number(
    env.TEXT_WORKER_TIMEOUT_MS
  );

  return Number.isFinite(configured) && configured > 0
    ? configured
    : DEFAULT_TIMEOUT;
}

// ============================================
// RESPONSE HELPERS
// ============================================

async function readJsonResponse(response) {
  const contentLength = Number(
    response.headers.get('content-length')
  );

  if (
    Number.isFinite(contentLength) &&
    contentLength > MAX_RESPONSE_BYTES
  ) {
    throw new Error(
      'Text worker response is too large.'
    );
  }

  const responseText = await response.text();

  if (
    Buffer.byteLength(responseText, 'utf8') >
    MAX_RESPONSE_BYTES
  ) {
    throw new Error(
      'Text worker response is too large.'
    );
  }

  try {
    return JSON.parse(responseText);
  } catch {
    throw new Error(
      'Text worker returned invalid JSON.'
    );
  }
}

function extractText(data) {
  const output =
    data?.text ??
    data?.output ??
    data?.content;

  if (typeof output !== 'string') {
    throw new Error(
      'Text worker did not return a text response.'
    );
  }

  const text = output.trim();

  if (!text) {
    throw new Error(
      'Text worker returned an empty response.'
    );
  }

  if (text.length > MAX_TEXT_LENGTH) {
    throw new Error(
      'Text worker response exceeds the allowed length.'
    );
  }

  return text;
}

// ============================================
// GENERATE TEXT
// ============================================

async function generateText({
  system,
  prompt,
  responseFormat = 'json',
  signal
} = {}) {
  if (
    typeof prompt !== 'string' ||
    !prompt.trim()
  ) {
    throw new Error(
      'A valid prompt is required.'
    );
  }

  if (prompt.length > MAX_TEXT_LENGTH) {
    throw new Error(
      'Prompt exceeds the maximum allowed length.'
    );
  }

  if (
    system !== undefined &&
    (
      typeof system !== 'string' ||
      system.length > MAX_TEXT_LENGTH
    )
  ) {
    throw new Error(
      'Invalid system instruction.'
    );
  }

  if (
    !['json', 'text'].includes(responseFormat)
  ) {
    throw new Error(
      'Response format must be json or text.'
    );
  }

  const workerUrl = getWorkerUrl();
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    getTimeout()
  );

  const abortFromParent = () => {
    controller.abort();
  };

  if (signal?.aborted) {
    clearTimeout(timeout);
    throw new Error(
      'Text generation request was cancelled.'
    );
  }

  signal?.addEventListener(
    'abort',
    abortFromParent,
    { once: true }
  );

  try {
    const headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    };

    if (env.WORKER_SECRET) {
      headers['x-worker-secret'] = env.WORKER_SECRET;
    }

    const response = await fetch(workerUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        system: system || '',
        prompt: prompt.trim(),
        responseFormat
      }),
      signal: controller.signal
    });

    const data = await readJsonResponse(response);

    if (!response.ok) {
      throw new Error(
        data.message ||
        data.error ||
        `Text worker returned HTTP ${response.status}.`
      );
    }

    if (data.success === false) {
      throw new Error(
        data.message ||
        data.error ||
        'Text generation failed.'
      );
    }

    return {
      text: extractText(data)
    };

  } catch (error) {
    if (error.name === 'AbortError') {
      if (signal?.aborted) {
        throw new Error(
          'Text generation request was cancelled.'
        );
      }

      throw new Error(
        'Text generation worker timed out.'
      );
    }

    throw error;

  } finally {
    clearTimeout(timeout);

    signal?.removeEventListener(
      'abort',
      abortFromParent
    );
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  generateText
};
