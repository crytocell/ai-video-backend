
'use strict';

const DEFAULT_TIMEOUT_MS = 120000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

function getTextWorkerConfig() {
  const endpoint = process.env.TEXT_WORKER_URL;

  if (!endpoint) {
    const error = new Error('Text generation worker is not configured.');
    error.statusCode = 503;
    throw error;
  }

  let url;

  try {
    url = new URL(endpoint);
  } catch {
    const error = new Error('TEXT_WORKER_URL is invalid.');
    error.statusCode = 500;
    throw error;
  }

  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
  ) {
    const error = new Error('Text worker must use HTTPS.');
    error.statusCode = 500;
    throw error;
  }

  return {
    url: url.toString(),
    secret: process.env.WORKER_SECRET || '',
    timeout: Number(process.env.TEXT_WORKER_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS
  };
}

async function generateText({
  system,
  prompt,
  responseFormat = 'json',
  signal
}) {
  if (!system || !prompt) {
    throw new Error('A system instruction and prompt are required.');
  }

  const config = getTextWorkerConfig();
  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort(new Error('Text generation timed out.'));
  }, config.timeout);

  const abortFromParent = () => controller.abort(signal.reason);

  if (signal) {
    if (signal.aborted) {
      controller.abort(signal.reason);
    } else {
      signal.addEventListener('abort', abortFromParent, { once: true });
    }
  }

  try {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json'
    };

    if (config.secret) {
      headers['x-worker-secret'] = config.secret;
    }

    const response = await fetch(config.url, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        system,
        prompt,
        responseFormat
      })
    });

    const raw = await response.text();

    if (Buffer.byteLength(raw, 'utf8') > MAX_RESPONSE_BYTES) {
      throw new Error('Text worker response is too large.');
    }

    let data;

    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error('Text worker returned invalid JSON.');
    }

    if (!response.ok) {
      const error = new Error(
        data.message || `Text worker request failed (${response.status}).`
      );
      error.statusCode = response.status >= 500 ? 503 : 502;
      throw error;
    }

    if (data.success === false) {
      throw new Error(data.message || 'Text generation failed.');
    }

    const text =
      typeof data.text === 'string' ? data.text :
      typeof data.output === 'string' ? data.output :
      typeof data.content === 'string' ? data.content :
      null;

    if (!text || !text.trim()) {
      throw new Error('Text worker did not return generated text.');
    }

    return { text: text.trim() };
  } catch (error) {
    if (error.name === 'AbortError') {
      const timeoutError = new Error('Text generation timed out.');
      timeoutError.statusCode = 504;
      throw timeoutError;
    }

    throw error;
  } finally {
    clearTimeout(timeout);

    if (signal) {
      signal.removeEventListener('abort', abortFromParent);
    }
  }
}

module.exports = {
  generateText
};
