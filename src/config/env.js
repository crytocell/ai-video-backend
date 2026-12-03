
'use strict';

require('dotenv').config();

function getString(name, fallback = '') {
  return process.env[name] || fallback;
}

function getNumber(name, fallback) {
  const value = Number(process.env[name]);

  return Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function getBoolean(name, fallback = false) {
  const value = process.env[name];

  if (value === undefined) return fallback;

  return value.trim().toLowerCase() === 'true';
}

  if (value === undefined) return fallback;

  return value.toLowerCase() === 'true';
}

const env = Object.freeze({
  // ==========================================
  // APPLICATION
  // ==========================================

  NODE_ENV: getString('NODE_ENV', 'development'),
  PORT: getNumber('PORT', 3000),
  APP_URL: getString('APP_URL'),

  // ==========================================
  // AIRTABLE
  // ==========================================

  AIRTABLE_API_KEY: getString('AIRTABLE_API_KEY'),
  AIRTABLE_BASE_ID: getString('AIRTABLE_BASE_ID'),

  // ==========================================
  // AUTHENTICATION
  // ==========================================

  JWT_SECRET: getString('JWT_SECRET'),
  JWT_EXPIRES_IN: getString('JWT_EXPIRES_IN', '7d'),

  // ==========================================
  // WORKER SECURITY
  // ==========================================

  WORKER_SECRET: getString('WORKER_SECRET'),

  // ==========================================
  // NETLIFY STORAGE
  // ==========================================

  NETLIFY_SITE_ID: getString('NETLIFY_SITE_ID'),
  NETLIFY_AUTH_TOKEN: getString('NETLIFY_AUTH_TOKEN'),

  // ==========================================
  // TEXT GENERATION
  // ==========================================

  TEXT_WORKER_URL: getString('TEXT_WORKER_URL'),
  TEXT_WORKER_TIMEOUT_MS: getNumber(
    'TEXT_WORKER_TIMEOUT_MS',
    60000
  ),

  // ==========================================
  // HUGGING FACE VIDEO
  // ==========================================

  HF_GPU_ENABLED: getBoolean('HF_GPU_ENABLED', false),
  HF_TOKEN: getString('HF_TOKEN'),

  HF_VIDEO_SPACE_URL: getString(
    'HF_VIDEO_SPACE_URL',
    'https://lightricks-ltx-video-distilled.hf.space'
  ),

  // ==========================================
  // VIDEO WORKERS
  // ==========================================

  LIGHTNING_WORKER_URL: getString('LIGHTNING_WORKER_URL'),

  // ==========================================
  // VOICE WORKER
  // ==========================================

  PIPER_WORKER_URL: getString('PIPER_WORKER_URL'),

  // ==========================================
  // LIP-SYNC WORKER
  // ==========================================

  LIPSYNC_WORKER_URL: getString('LIPSYNC_WORKER_URL'),

  // ==========================================
  // RENDER WORKER
  // ==========================================

  RENDER_WORKER_URL: getString('RENDER_WORKER_URL'),

  // ==========================================
  // TIMEOUTS
  // ==========================================

  PROVIDER_TIMEOUT_MS: getNumber(
    'PROVIDER_TIMEOUT_MS',
    180000
  ),

  RENDER_TIMEOUT_MS: getNumber(
    'RENDER_TIMEOUT_MS',
    30000
  ),

  // ==========================================
  // FILE LIMITS
  // ==========================================

  MAX_IMAGE_SIZE: getNumber(
    'MAX_IMAGE_SIZE',
    8 * 1024 * 1024
  ),

  MAX_AUDIO_SIZE: getNumber(
    'MAX_AUDIO_SIZE',
    20 * 1024 * 1024
  ),

  MAX_VIDEO_SIZE: getNumber(
    'MAX_VIDEO_SIZE',
    100 * 1024 * 1024
  ),

  // ==========================================
  // VIDEO LIMITS
  // ==========================================

  MAX_VIDEO_DURATION: 30,
  MAX_SCENE_DURATION: 8.5,

  // ==========================================
  // VOICE OPTIONS
  // ==========================================

  SUPPORTED_LANGUAGES: Object.freeze([
    'English'
  ]),

  SUPPORTED_ACCENTS: Object.freeze([
    'American',
    'British'
  ])
});

module.exports = env;
