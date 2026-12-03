
'use strict';

const DEFAULT_REQUEST_TIMEOUT = 30000;
const DOWNLOAD_TIMEOUT = 300000;
const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;

const PROVIDER_NAME = 'render-worker';

// ============================================
// CONFIGURATION
// ============================================

function getConfiguration() {
  const baseUrl = String(
    process.env.RENDER_WORKER_URL || ''
  ).trim().replace(/\/+$/, '');

  const secret = String(
    process.env.WORKER_SECRET || ''
  ).trim();

  if (!baseUrl) {
    throw new Error(
      'RENDER_WORKER_URL is not configured.'
    );
  }

  if (!secret) {
    throw new Error(
      'WORKER_SECRET is not configured.'
    );
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(baseUrl);
  } catch (error) {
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
    !(
      parsedUrl.protocol === 'http:' &&
      isLocalhost
    )
  ) {
    throw new Error(
      'Render worker URL must use HTTPS.'
    );
  }

  return {
    baseUrl,
    secret
  };
}

// ============================================
// VALIDATION
// ============================================

function validateTaskId(taskId) {
  if (
    typeof taskId !== 'string' ||
    !/^[a-f0-9-]{36}$/i.test(taskId)
  ) {
    throw new Error(
      'Invalid render task ID.'
    );
  }

  return taskId;
}

function validateSpecification(specification) {
  if (
    !specification ||
    typeof specification !== 'object' ||
    Array.isArray(specification)
  ) {
    throw new Error(
      'Render specification is required.'
    );
  }

  if (
    typeof specification.userId !== 'string' ||
    !specification.userId.trim()
  ) {
    throw new Error(
      'Render specification requires a user ID.'
    );
  }

  if (
    !Array.isArray(specification.scenes) ||
    specification.scenes.length === 0
  ) {
    throw new Error(
      'Render specification requires at least one scene.'
    );
  }

  return specification;
}

// ============================================
// HTTP REQUEST HELPER
// ============================================

async function requestWorker(
  endpoint,
  options = {}
) {
  const config = getConfiguration();

  const timeout = Number(options.timeout) > 0
    ? Number(options.timeout)
    : DEFAULT_REQUEST_TIMEOUT;

  const controller = new AbortController();

  const timer = setTimeout(() => {
    controller.abort();
  }, timeout);

  const headers = {
    'X-Worker-Secret': config.secret,
    ...(options.headers || {})
  };

  try {
    const response = await fetch(
      `${config.baseUrl}${endpoint}`,
      {
        method: options.method || 'GET',
        headers,
        body: options.body,
        signal: controller.signal
      }
    );

    return response;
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

// ============================================
// RESPONSE ERROR HANDLING
// ============================================

async function readErrorResponse(response) {
  let message = `Render worker returned HTTP ${response.status}.`;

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
      } catch (error) {
        message = text.slice(0, 1000) || message;
      }
    }
  } catch (error) {
    // Keep the original HTTP error message.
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

// ============================================
// SUBMIT RENDER
// ============================================

async function submitRender(specification) {
  const payload = validateSpecification(
    specification
  );

  const response = await requestWorker(
    '/renders',
    {
      method: 'POST',
      timeout: DEFAULT_REQUEST_TIMEOUT,
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify(payload)
    }
  );

  await requireSuccessfulResponse(response);

  let data;

  try {
    data = await response.json();
  } catch (error) {
    throw new Error(
      'Render worker returned an invalid submission response.'
    );
  }

  if (
    data.success !== true ||
    !data.taskId
  ) {
    throw new Error(
      data.error ||
      data.message ||
      'Render worker did not accept the job.'
    );
  }

  const taskId = validateTaskId(
    String(data.taskId)
  );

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

// Compatibility alias for existing callers.
async function createRenderJob(specification) {
  return submitRender(specification);
}

// ============================================
// GET RENDER STATUS
// ============================================

async function getRenderStatus(taskId) {
  validateTaskId(taskId);

  const response = await requestWorker(
    `/renders/${encodeURIComponent(taskId)}`,
    {
      method: 'GET',
      timeout: DEFAULT_REQUEST_TIMEOUT,
      headers: {
        'Accept': 'application/json'
      }
    }
  );

  await requireSuccessfulResponse(response);

  let data;

  try {
    data = await response.json();
  } catch (error) {
    throw new Error(
      'Render worker returned an invalid status response.'
    );
  }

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
      Math.min(
        100,
        Number(data.progress) || 0
      )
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

// ============================================
// DOWNLOAD RENDERED VIDEO
// ============================================

async function downloadRenderOutput(taskId) {
  validateTaskId(taskId);

  const response = await requestWorker(
    `/renders/${encodeURIComponent(taskId)}/download`,
    {
      method: 'GET',
      timeout: DOWNLOAD_TIMEOUT,
      headers: {
        'Accept': 'video/mp4, application/octet-stream'
      }
    }
  );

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
      `Unexpected render download content type: ${contentType || 'missing'}.`
    );
  }

  const contentLength = Number(
    response.headers.get('content-length') || 0
  );

  if (
    contentLength > MAX_DOWNLOAD_BYTES
  ) {
    throw new Error(
      'Rendered video exceeds the 100 MB download limit.'
    );
  }

  const arrayBuffer = await response.arrayBuffer();

  const buffer = Buffer.from(arrayBuffer);

  if (!buffer.length) {
    throw new Error(
      'Render worker returned an empty video.'
    );
  }

  if (buffer.length > MAX_DOWNLOAD_BYTES) {
    throw new Error(
      'Rendered video exceeds the 100 MB download limit.'
    );
  }

  // MP4 files contain the ftyp box near the beginning.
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
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  submitRender,
  createRenderJob,
  getRenderStatus,
  downloadRenderOutput
};
