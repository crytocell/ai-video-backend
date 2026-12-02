
const BASE_URL = 'https://api.dev.runwayml.com/v1';
const API_VERSION = '2024-11-06';

const getHeaders = () => {
  if (!process.env.RUNWAY_API_KEY) {
    throw new Error('RUNWAY_API_KEY is not configured');
  }

  return {
    Authorization: `Bearer ${process.env.RUNWAY_API_KEY}`,
    'Content-Type': 'application/json',
    'X-Runway-Version': API_VERSION
  };
};

const request = async (path, options = {}) => {
  const response = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      ...getHeaders(),
      ...options.headers
    }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = new Error(
      data.message || data.error || 'Runway API request failed'
    );

    error.status = response.status;
    error.details = data;
    throw error;
  }

  return data;
};

exports.createTextVideo = async ({
  prompt,
  duration,
  aspectRatio,
  model
}) => {
  const result = await request('/text_to_video', {
    method: 'POST',
    body: JSON.stringify({
      model: model || 'seedance2_5',
      promptText: prompt,
      duration,
      ratio: aspectRatio,
      audio: true
    })
  });

  const taskId = result.id || result.taskId;

  if (!taskId) {
    throw new Error('Runway did not return a task ID');
  }

  return {
    taskId,
    raw: result
  };
};

exports.getTask = async (taskId) => {
  return request(`/tasks/${encodeURIComponent(taskId)}`);
};

exports.cancelTask = async (taskId) => {
  return request(`/tasks/${encodeURIComponent(taskId)}`, {
    method: 'DELETE'
  });
};
