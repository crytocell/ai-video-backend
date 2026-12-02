
// src/providers/video/huggingfaceLtx.js

const SPACE_URL = (
  process.env.HF_SPACE_URL ||
  'https://lightricks-ltx-video-distilled.hf.space'
).replace(/\/+$/, '');

const API_NAME = 'text_to_video';

const getHeaders = () => {
  const headers = {
    'Content-Type': 'application/json'
  };

  if (process.env.HF_TOKEN) {
    headers.Authorization = `Bearer ${process.env.HF_TOKEN}`;
  }

  return headers;
};

const getDimensions = (aspectRatio) => {
  const dimensions = {
    '1280:720': { width: 704, height: 512 },
    '720:1280': { width: 512, height: 704 },
    '960:960': { width: 512, height: 512 }
  };

  return dimensions[aspectRatio] || dimensions['1280:720'];
};

exports.submitTextToVideo = async ({
  prompt,
  duration,
  aspectRatio
}) => {
  if (!SPACE_URL.startsWith('https://')) {
    throw new Error('Invalid Hugging Face Space URL');
  }

  const { width, height } = getDimensions(aspectRatio);

  const data = [
    prompt,
    'worst quality, blurry, distorted, watermark',
    '',
    '',
    height,
    width,
    'text-to-video',
    Number(duration),
    9,
    42,
    true,
    1,
    true
  ];

  const response = await fetch(
    `${SPACE_URL}/gradio_api/call/${API_NAME}`,
    {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({ data }),
      signal: AbortSignal.timeout(20000)
    }
  );

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      result.error ||
      `Hugging Face submission failed: HTTP ${response.status}`
    );
  }

  if (!result.event_id) {
    throw new Error('Hugging Face did not return a generation ID');
  }

  return {
    eventId: result.event_id
  };
};

exports.waitForVideo = async (eventId) => {
  const response = await fetch(
    `${SPACE_URL}/gradio_api/call/${API_NAME}/${encodeURIComponent(eventId)}`,
    {
      method: 'GET',
      headers: getHeaders(),
      signal: AbortSignal.timeout(13 * 60 * 1000)
    }
  );

  if (!response.ok) {
    throw new Error(
      `Unable to retrieve generated video: HTTP ${response.status}`
    );
  }

  const raw = await response.text();
  const blocks = raw.split(/\r?\n\r?\n/).filter(Boolean);

  for (const block of blocks.reverse()) {
    const eventMatch = block.match(/^event:\s*(\S+)/m);
    const dataMatch = block.match(/^data:\s*(.+)$/m);

    if (!eventMatch || !dataMatch) continue;

    if (eventMatch[1] === 'error') {
      throw new Error(
        `Video model error: ${dataMatch[1].slice(0, 500)}`
      );
    }

    if (eventMatch[1] !== 'complete') continue;

    let payload;

    try {
      payload = JSON.parse(dataMatch[1]);
    } catch {
      throw new Error('Invalid video result returned by Hugging Face');
    }

    const output = Array.isArray(payload)
      ? payload[0]
      : payload;

    const videoUrl =
      output?.video?.url ||
      output?.url ||
      output?.video_url ||
      (typeof output === 'string' ? output : null);

    if (!videoUrl || !videoUrl.startsWith('http')) {
      throw new Error('The model completed without a valid video URL');
    }

    return {
      videoUrl
    };
  }

  throw new Error(
    'The video-generation stream ended without a completed result'
  );
};
