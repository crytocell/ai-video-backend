
'use strict';

const DEFAULT_REQUEST_TIMEOUT = 30000;
const DOWNLOAD_TIMEOUT = 300000;
const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;

const PROVIDER_NAME = 'render-worker';

function getConfiguration() {
  const baseUrl = String(
    process.env.RENDER_WORKER_URL || ''
  ).trim().replace(/\/+$/, '');

  const secret = String(
    process.env.WORKER_SECRET || ''
  ).trim();

  if (!baseUrl || !secret) {
    throw new Error(
      'Render worker URL or secret is not configured.'
    );
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(baseUrl);
  } catch {
    throw new Error(
      'RENDER_WORKER_URL is not a valid URL.'
    );
  }

  const isLocalhost = [
    'localhost',
    '127.0.0.1',
    '::1'
  ].includes(parsedUrl.hostname);

  if (
    parsedUrl.protocol !== 'https:' &&
    !(parsedUrl.protocol === 'http:' && isLocalhost)
  ) {
    throw new Error(
      'Render worker URL must use HTTPS.'
    );
  }

  return { baseUrl, secret };
}

function validateTaskId(taskId) {
  if (
    typeof taskId !== 'string' ||
    !/^[a-f0-9-]{36}$/i.test(taskId)
  ) {
    throw new Error('Invalid render task ID.');
  }

  return taskId;
}

function validateSpecification(specification) {
  if (
    !specification ||
    typeof specification !== 'object' ||
    Array.isArray(specification) ||
    typeof specification.userId !== 'string' ||
    !specification.userId.trim() ||
    !Array.isArray(specification.scenes) ||
    !specification.scenes.length
  ) {
    throw new Error(
      'A valid render specification is required.'
    );
  }

  return specification;
}

async function requestWorker(endpoint, options = {}) {
  const config = getConfiguration();

  const timeout = Number(options.timeout) > 0
    ? Number(options.timeout)
    : DEFAULT_REQUEST_TIMEOUT;

  const controller = new AbortController();

  const timer = setTimeout(
    () => controller.abort(),
    timeout
  );

  try {
    return await fetch(
      `${config.baseUrl}${endpoint}`,
      {
        method: options.method || 'GET',
        headers: {
          'X-Worker-Secret': config.secret,
          ...(options.headers || {})
        },
        body: options.body,
        signal: controller.signal
      }
    );
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(
        'Render worker request timed out.'
      );
    }

    throw new Error(
      `Unable to reach render worker: ${error.message}`
    );
  } finally {
    clearTimeout(timer);
  }
}

async function readErrorResponse(response) {
  let message =
    `Render worker returned HTTP ${response.status}.`;

  try {
    const text = await response.text();

    if (text) {
      try {
        const data = JSON.parse(text);
        message =
          data.message ||
          data.error ||
          data.details ||
          message;
      } catch {
        message = text.slice(0, 1000);
      }
    }
  } catch {
    // Preserve the original HTTP error.
  }

  return message;
}

async function requireSuccessfulResponse(response) {
  if (!response.ok) {
    throw new Error(
      await readErrorResponse(response)
    );
  }

  return response;
}

async function submitRender(specification) {
  const payload = validateSpecification(specification);

  const response = await requestWorker('/renders', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  await requireSuccessfulResponse(response);

  const data = await response.json();

  if (data.success !== true || !data.taskId) {
    throw new Error(
      data.error ||
      data.message ||
      'Render worker did not accept the job.'
    );
  }

  const taskId = validateTaskId(String(data.taskId));

  return {
    success: true,
    pending: data.pending === true,
    taskId,
    providerTaskId: taskId,
    status: data.status || 'Queued',
    progress: Number(data.progress) || 0,
    provider: data.provider || PROVIDER_NAME,
    output: data.output || null
  };
}

async function createRenderJob(specification) {
  return submitRender(specification);
}

async function getRenderStatus(taskId) {
  validateTaskId(taskId);

  const response = await requestWorker(
    `/renders/${encodeURIComponent(taskId)}`,
    {
      headers: {
        'Accept': 'application/json'
      }
    }
  );

  await requireSuccessfulResponse(response);

  const data = await response.json();

  if (data.success !== true) {
    throw new Error(
      data.error ||
      data.message ||
      'Unable to retrieve render status.'
    );
  }

  return {
    success: true,
    taskId: data.taskId || taskId,
    status: data.status || 'Processing',
    progress: Math.max(
      0,
      Math.min(100, Number(data.progress) || 0)
    ),
    storageKey: data.storageKey || null,
    videoUrl: data.videoUrl || null,
    output: data.output || null,
    error: data.error || null,
    createdAt: data.createdAt || null,
    updatedAt: data.updatedAt || null,
    completedAt: data.completedAt || null
  };
}

async function downloadRenderOutput(taskId) {
  validateTaskId(taskId);

  const config = getConfiguration();
  const controller = new AbortController();

  const timer = setTimeout(
    () => controller.abort(),
    DOWNLOAD_TIMEOUT
  );

  try {
    let response;

    try {
      response = await fetch(
        `${config.baseUrl}/renders/${encodeURIComponent(taskId)}/download`,
        {
          method: 'GET',
          headers: {
            'X-Worker-Secret': config.secret,
            'Accept': 'video/mp4, application/octet-stream'
          },
          signal: controller.signal
        }
      );
    } catch (error) {
      if (error.name === 'AbortError') {
        throw new Error(
          'Render video download timed out.'
        );
      }

      throw new Error(
        `Unable to download rendered video: ${error.message}`
      );
    }

    await requireSuccessfulResponse(response);

    const contentType = String(
      response.headers.get('content-type') || ''
    )
      .split(';')[0]
      .trim()
      .toLowerCase();

    if (
      contentType !== 'video/mp4' &&
      contentType !== 'application/octet-stream'
    ) {
      throw new Error(
        'Unexpected render download content type.'
      );
    }

    const contentLength = Number(
      response.headers.get('content-length') || 0
    );

    if (contentLength > MAX_DOWNLOAD_BYTES) {
      throw new Error(
        'Rendered video exceeds the 100 MB download limit.'
      );
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (
      !buffer.length ||
      buffer.length > MAX_DOWNLOAD_BYTES
    ) {
      throw new Error(
        'Rendered video is empty or exceeds the 100 MB limit.'
      );
    }

    if (
      buffer.length < 12 ||
      buffer.toString('ascii', 4, 8) !== 'ftyp'
    ) {
      throw new Error(
        'Downloaded file is not a valid MP4 video.'
      );
    }

    return {
      success: true,
      buffer,
      contentType: 'video/mp4',
      size: buffer.length,
      taskId
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  submitRender,
  createRenderJob,
  getRenderStatus,
  downloadRenderOutput
};
