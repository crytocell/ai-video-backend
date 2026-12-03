
'use strict';

const express = require('express');

const app = express();

const PORT = Number(process.env.PORT) || 10000;
const WORKER_SECRET = process.env.WORKER_SECRET || '';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';

const GEMINI_MODEL =
  process.env.GEMINI_MODEL || 'gemini-2.5-flash';

const MAX_TEXT_LENGTH = 50000;
const MAX_OUTPUT_TOKENS = 8192;

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

function verifyWorkerSecret(req, res, next) {
  const provided = req.headers['x-worker-secret'];

  if (
    !WORKER_SECRET ||
    WORKER_SECRET.length < 32 ||
    typeof provided !== 'string' ||
    provided.length !== WORKER_SECRET.length
  ) {
    return res.status(401).json({
      success: false,
      message: 'Unauthorized worker request.'
    });
  }

  const crypto = require('crypto');

  const valid = crypto.timingSafeEqual(
    Buffer.from(provided),
    Buffer.from(WORKER_SECRET)
  );

  if (!valid) {
    return res.status(401).json({
      success: false,
      message: 'Unauthorized worker request.'
    });
  }

  next();
}

app.get('/health', (req, res) => {
  res.json({
    success: true,
    service: 'flow-text-worker',
    status: 'running',
    model: GEMINI_MODEL
  });
});

app.post('/', verifyWorkerSecret, async (req, res) => {
  try {
    if (!GEMINI_API_KEY) {
      return res.status(503).json({
        success: false,
        message: 'Gemini API key is not configured.'
      });
    }

    const {
      system = '',
      prompt,
      responseFormat = 'json'
    } = req.body || {};

    if (
      typeof prompt !== 'string' ||
      !prompt.trim() ||
      prompt.length > MAX_TEXT_LENGTH
    ) {
      return res.status(400).json({
        success: false,
        message: 'A valid prompt is required.'
      });
    }

    if (
      typeof system !== 'string' ||
      system.length > MAX_TEXT_LENGTH
    ) {
      return res.status(400).json({
        success: false,
        message: 'Invalid system instruction.'
      });
    }

    if (!['json', 'text'].includes(responseFormat)) {
      return res.status(400).json({
        success: false,
        message: 'Response format must be json or text.'
      });
    }

    const contents = [];

    if (system.trim()) {
      contents.push({
        role: 'user',
        parts: [{ text: system }]
      });

      contents.push({
        role: 'model',
        parts: [{
          text: 'I will follow these instructions when responding.'
        }]
      });
    }

    contents.push({
      role: 'user',
      parts: [{ text: prompt.trim() }]
    });

    const generationConfig = {
      temperature: 0.7,
      maxOutputTokens: MAX_OUTPUT_TOKENS
    };

    if (responseFormat === 'json') {
      generationConfig.responseMimeType = 'application/json';
    }

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': GEMINI_API_KEY
        },
        body: JSON.stringify({
          contents,
          generationConfig
        }),
        signal: AbortSignal.timeout(110000)
      }
    );

    const data = await response.json();

    if (!response.ok) {
      const message =
        data.error?.message ||
        `Gemini API returned HTTP ${response.status}.`;

      return res.status(
        response.status === 429 ? 429 : 502
      ).json({
        success: false,
        message
      });
    }

    const text = (
      data.candidates?.[0]?.content?.parts || []
    )
      .map(part => part.text || '')
      .join('')
      .trim();

    if (!text) {
      return res.status(502).json({
        success: false,
        message: 'Gemini returned an empty response.'
      });
    }

    if (Buffer.byteLength(text, 'utf8') > 2 * 1024 * 1024) {
      return res.status(502).json({
        success: false,
        message: 'Generated response is too large.'
      });
    }

    return res.json({
      success: true,
      text,
      model: GEMINI_MODEL,
      responseFormat
    });

  } catch (error) {
    const timedOut = error.name === 'TimeoutError' ||
      error.name === 'AbortError';

    return res.status(timedOut ? 504 : 500).json({
      success: false,
      message: timedOut
        ? 'Gemini generation request timed out.'
        : 'Text generation failed.'
    });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Flow text worker listening on port ${PORT}`);
});
