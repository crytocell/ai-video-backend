
const MAX_VIDEO_SIZE = 100 * 1024 * 1024;
const TIMEOUT_MS = 300000;

function getWorkerConfig() {
  const endpoint = process.env.LIPSYNC_WORKER_URL;
  const secret = process.env.WORKER_SECRET;

  if (!endpoint) {
    const error = new Error('Lip-sync worker is not configured.');
    error.statusCode = 503;
    throw error;
  }

  let url;

  try {
    url = new URL(endpoint);
  } catch {
    throw new Error('Lip-sync worker URL is invalid.');
  }

  if (url.protocol !== 'https:' && url.hostname !== 'localhost') {
    throw new Error('Lip-sync worker must use HTTPS.');
  }

  return {
    endpoint: url.toString(),
    secret
  };
}

async function synchronize(input) {
  const config = getWorkerConfig();

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    TIMEOUT_MS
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
        audioBase64: input.audio.toString('base64'),
        audioContentType: input.audioContentType,
        videoBase64: input.video.toString('base64'),
        videoContentType: input.videoContentType,
        characterId: input.characterId,
        options: input.options
      }),
      signal: controller.signal,
      redirect: 'error'
    });

    if (!response.ok) {
      const error = new Error(
        `Lip-sync worker returned HTTP ${response.status}.`
      );

      error.statusCode = response.status === 429 ? 429 : 502;
      throw error;
    }

    const data = await response.json();

    if (!data.success || typeof data.videoBase64 !== 'string') {
      throw new Error('Lip-sync worker returned an invalid response.');
    }

    const video = Buffer.from(data.videoBase64, 'base64');

    if (!video.length || video.length > MAX_VIDEO_SIZE) {
      throw new Error('Lip-sync worker returned an invalid video size.');
    }

    if (video.toString('base64') !== data.videoBase64.replace(/\s/g, '')) {
      throw new Error('Lip-sync worker returned invalid video encoding.');
    }

    const contentType = data.contentType || 'video/mp4';

    if (!['video/mp4', 'video/webm'].includes(contentType)) {
      throw new Error('Lip-sync worker returned an unsupported video format.');
    }

    return {
      video,
      contentType,
      provider: data.provider || 'configured-lipsync-worker'
    };
  } catch (error) {
    if (error.name === 'AbortError') {
      const timeoutError = new Error('Lip-sync generation timed out.');
      timeoutError.statusCode = 504;
      throw timeoutError;
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = {
  synchronize
};
