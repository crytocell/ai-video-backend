
'use strict';

const env = require('../../config/env');

const DEFAULT_TIMEOUT = 120000;
const MAX_TEXT_LENGTH = 3000;

const ALLOWED_ACCENTS = [
  'American',
  'British'
];

const ALLOWED_LANGUAGES = [
  'English'
];

// ============================================
// HELPERS
// ============================================

function normalizeAccent(accent) {
  const match = ALLOWED_ACCENTS.find(
    item => item.toLowerCase() === String(accent || '').toLowerCase()
  );

  return match || null;
}

function normalizeLanguage(language) {
  const match = ALLOWED_LANGUAGES.find(
    item => item.toLowerCase() === String(language || '').toLowerCase()
  );

  return match || null;
}

function normalizeSettings(settings = {}) {
  return {
    speed: Math.min(
      2,
      Math.max(0.5, Number(settings.speed) || 1)
    ),
    pitch: Math.min(
      12,
      Math.max(-12, Number(settings.pitch) || 0)
    ),
    volume: Math.min(
      1,
      Math.max(0, Number(settings.volume ?? 1))
    )
  };
}

function getWorkerUrl() {
  const url = String(env.PIPER_WORKER_URL || '').trim();

  if (!url) {
    throw new Error(
      'Piper voice worker is not configured.'
    );
  }

  return url.replace(/\/+$/, '');
}

function getTimeout() {
  const timeout = Number(env.PROVIDER_TIMEOUT_MS);

  return Number.isFinite(timeout) && timeout > 0
    ? timeout
    : DEFAULT_TIMEOUT;
}

function decodeAudio(base64) {
  if (typeof base64 !== 'string' || !base64.trim()) {
    throw new Error(
      'Piper worker returned an empty audio file.'
    );
  }

  const buffer = Buffer.from(base64, 'base64');

  if (!buffer.length) {
    throw new Error(
      'Piper worker returned invalid audio data.'
    );
  }

  return buffer;
}

// ============================================
// GENERATE SPEECH
// ============================================

async function generateSpeech({
  text,
  language = 'English',
  accent = 'American',
  voiceModel,
  settings = {},
  outputFormat = 'wav'
} = {}) {
  if (
    typeof text !== 'string' ||
    !text.trim() ||
    text.length > MAX_TEXT_LENGTH
  ) {
    throw new Error(
      `Speech text must contain between 1 and ${MAX_TEXT_LENGTH} characters.`
    );
  }

  const normalizedAccent = normalizeAccent(accent);
  const normalizedLanguage = normalizeLanguage(language);

  if (!normalizedAccent) {
    throw new Error(
      'Only American and British accents are supported.'
    );
  }

  if (!normalizedLanguage) {
    throw new Error(
      'Unsupported voice language.'
    );
  }

  if (outputFormat !== 'wav') {
    throw new Error(
      'Piper worker currently supports WAV output only.'
    );
  }

  if (
    voiceModel !== undefined &&
    (
      typeof voiceModel !== 'string' ||
      voiceModel.length > 150
    )
  ) {
    throw new Error('Invalid voice model.');
  }

  const workerUrl = getWorkerUrl();
  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    getTimeout()
  );

  const payload = {
    text: text.trim(),
    language: normalizedLanguage,
    accent: normalizedAccent,
    voiceModel: voiceModel || undefined,
    settings: normalizeSettings(settings),
    outputFormat: 'wav'
  };

  try {
    const headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    };

    if (env.WORKER_SECRET) {
      headers['X-Worker-Secret'] = env.WORKER_SECRET;
    }

    const response = await fetch(workerUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    const responseText = await response.text();

    let result;

    try {
      result = JSON.parse(responseText);
    } catch {
      throw new Error(
        'Piper worker returned an invalid JSON response.'
      );
    }

    if (!response.ok) {
      throw new Error(
        result.message ||
        result.error ||
        `Piper worker returned HTTP ${response.status}.`
      );
    }

    if (result.success === false) {
      throw new Error(
        result.message ||
        result.error ||
        'Piper speech generation failed.'
      );
    }

    const audioBase64 =
      result.audioBase64 ||
      result.audio ||
      result.data?.audioBase64;

    const audioBuffer = decodeAudio(audioBase64);

    return {
      success: true,
      buffer: audioBuffer,
      contentType: result.contentType || 'audio/wav',
      format: 'wav',
      duration: Number(result.duration) || null,
      voiceId: result.voiceId || voiceModel || null,
      accent: normalizedAccent,
      language: normalizedLanguage
    };

  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error('Piper voice generation timed out.');
    }

    throw error;

  } finally {
    clearTimeout(timeout);
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  generateSpeech,
  normalizeAccent,
  normalizeLanguage,
  normalizeSettings
};
