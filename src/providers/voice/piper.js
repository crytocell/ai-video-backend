
const WORKER_TIMEOUT_MS = 120000;
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

function getWorkerConfig() {
  const endpoint = process.env.PIPER_WORKER_URL;
  const secret = process.env.WORKER_SECRET;

  if (!endpoint) {
    const error = new Error('Piper speech worker is not configured.');
    error.statusCode = 503;
    throw error;
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(endpoint);
  } catch {
    throw new Error('Piper worker URL is invalid.');
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.hostname !== 'localhost') {
    throw new Error('Piper worker must use HTTPS.');
  }

  return { endpoint: parsedUrl.toString(), secret };
}

function decodeAudio(base64) {
  if (typeof base64 !== 'string' || !base64.trim()) {
    throw new Error('Piper worker returned no audio data.');
  }

  const buffer = Buffer.from(base64, 'base64');

  if (!buffer.length || buffer.length > MAX_AUDIO_BYTES) {
    throw new Error('Piper audio output is empty or exceeds the size limit.');
  }

  // Reject malformed base64 rather than accepting silently corrupted audio.
  if (buffer.toString('base64') !== base64.replace(/\s/g, '')) {
    throw new Error('Piper worker returned invalid audio encoding.');
  }

  return buffer;
}

async function generateSpeech(request) {
  const config = getWorkerConfig();

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    WORKER_TIMEOUT_MS
  );

  try {
    const headers = {
      'Content-Type': 'application/json'
    };

    if (config.secret) {
      headers['X-Worker-Secret'] = config.secret;
    }

    const response = await fetch(config.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        text: request.text,
        language: request.language,
        accent: request.accent,
        voiceModel: request.voiceModel,
        settings: request.settings,
        outputFormat: 'wav'
      }),
      signal: controller.signal,
      redirect: 'error'
    });

    if (!response.ok) {
      const error = new Error(
        `Piper worker returned HTTP ${response.status}.`
      );

      error.statusCode = response.status === 429 ? 429 : 502;
      throw error;
    }

    const data = await response.json();

    if (!data.success || !data.audioBase64) {
      throw new Error('Piper worker did not return a successful audio result.');
    }

    const audio = decodeAudio(data.audioBase64);

    const contentType = data.contentType || 'audio/wav';

    if (contentType !== 'audio/wav') {
      throw new Error('Piper worker returned an unsupported audio format.');
    }

    return {
      audio,
      contentType,
      duration: Number.isFinite(Number(data.duration))
        ? Number(data.duration)
        : null
    };
  } catch (error) {
    if (error.name === 'AbortError') {
      const timeoutError = new Error('Piper speech generation timed out.');
      timeoutError.statusCode = 504;
      throw timeoutError;
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  name: 'piper',
  generateSpeech
};
