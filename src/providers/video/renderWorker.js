
const REQUEST_TIMEOUT_MS = 30000;

function getConfig() {
  const endpoint = process.env.RENDER_WORKER_URL;
  const secret = process.env.WORKER_SECRET;

  if (!endpoint) {
    const error = new Error('Video rendering worker is not configured.');
    error.statusCode = 503;
    throw error;
  }

  let url;

  try {
    url = new URL(endpoint);
  } catch {
    throw new Error('Rendering worker URL is invalid.');
  }

  if (url.protocol !== 'https:' && url.hostname !== 'localhost') {
    throw new Error('Rendering worker must use HTTPS.');
  }

  return {
    endpoint: url.toString().replace(/\/+$/, ''),
    secret
  };
}

async function requestWorker(path, options = {}) {
  const config = getConfig();
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS
  );

  try {
    const headers = {
      'Content-Type': 'application/json'
    };

    if (config.secret) {
      headers['X-Worker-Secret'] = config.secret;
    }

    const response = await fetch(`${config.endpoint}${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body
        ? JSON.stringify(options.body)
        : undefined,
      signal: controller.signal,
      redirect: 'error'
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const error = new Error(
        data.message || `Rendering worker returned HTTP ${response.status}.`
      );

      error.statusCode = response.status === 429 ? 429 : 502;
      throw error;
    }

    return data;
  } catch (error) {
    if (error.name === 'AbortError') {
      const timeoutError = new Error('Rendering worker request timed out.');
      timeoutError.statusCode = 504;
      throw timeoutError;
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function submitRender(specification) {
  const data = await requestWorker('/renders', {
    method: 'POST',
    body: specification
  });

  if (!data.taskId) {
    throw new Error('Rendering worker did not provide a task ID.');
  }

  return {
    taskId: String(data.taskId),
    status: data.status || 'Queued'
  };
}

async function getRenderStatus(taskId) {
  const id = String(taskId || '').trim();

  if (!/^[a-zA-Z0-9_-]{1,150}$/.test(id)) {
    throw new Error('Invalid rendering task ID.');
  }

  const data = await requestWorker(
    `/renders/${encodeURIComponent(id)}`
  );

  return {
    success: true,
    taskId: id,
    status: data.status || 'Unknown',
    progress: Number.isFinite(Number(data.progress))
      ? Math.min(100, Math.max(0, Number(data.progress)))
      : 0,
    storageKey: data.storageKey || null,
    error: data.error || null
  };
}

module.exports = {
  submitRender,
  getRenderStatus
};
