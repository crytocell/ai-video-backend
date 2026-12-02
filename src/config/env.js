
'use strict';

require('dotenv').config();

// ============================================
// HELPERS
// ============================================

function getString(name, fallback = '') {
  const value = process.env[name];

  return value === undefined || value === null
    ? fallback
    : String(value).trim();
}

function getNumber(name, fallback) {
  const value = Number(process.env[name]);

  return Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function getBoolean(name, fallback = false) {
  const value = process.env[name];

  if (value === undefined || value === null || value === '') {
    return fallback;
  }

  return ['true', '1', 'yes', 'on'].includes(
    String(value).toLowerCase()
  );
}

// ============================================
// ENVIRONMENT
// ============================================

const env = {
  NODE_ENV: getString('NODE_ENV', 'development'),
  PORT: getNumber('PORT', 7700),

  // Airtable
  AIRTABLE_API_KEY: getString('AIRTABLE_API_KEY'),
  AIRTABLE_BASE_ID: getString('AIRTABLE_BASE_ID'),

  // Authentication
  JWT_SECRET: getString('JWT_SECRET'),
  JWT_EXPIRES_IN: getString('JWT_EXPIRES_IN', '7d'),

  // Worker authentication
  WORKER_SECRET: getString('WORKER_SECRET'),

  // Netlify media storage
  NETLIFY_SITE_ID: getString('NETLIFY_SITE_ID'),
  NETLIFY_AUTH_TOKEN: getString('NETLIFY_AUTH_TOKEN'),

  // Text generation worker
  TEXT_WORKER_URL: getString('TEXT_WORKER_URL'),
  TEXT_WORKER_TIMEOUT_MS: getNumber(
    'TEXT_WORKER_TIMEOUT_MS',
    120000
  ),

  // Video generation
  HF_GPU_ENABLED: getBoolean('HF_GPU_ENABLED', false),
  HF_TOKEN: getString('HF_TOKEN'),
  HF_VIDEO_SPACE_URL: getString(
    'HF_VIDEO_SPACE_URL',
    'https://lightricks-ltx-video-distilled.hf.space'
  ),

  // Optional external GPU worker
  LIGHTNING_WORKER_URL: getString('LIGHTNING_WORKER_URL'),

  // Voice generation
  PIPER_WORKER_URL: getString('PIPER_WORKER_URL'),

  // Lip-sync generation
  LIPSYNC_WORKER_URL: getString('LIPSYNC_WORKER_URL'),

  // Video rendering
  RENDER_WORKER_URL: getString('RENDER_WORKER_URL'),

  // Request timeouts
  PROVIDER_TIMEOUT_MS: getNumber(
    'PROVIDER_TIMEOUT_MS',
    300000
  ),

  RENDER_TIMEOUT_MS: getNumber(
    'RENDER_TIMEOUT_MS',
    600000
  ),

  // Upload limits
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

  // Project limits
  MAX_VIDEO_DURATION: 30,
  MAX_SCENE_DURATION: 8.5,

  // Supported voice settings
  SUPPORTED_LANGUAGES: ['English'],
  SUPPORTED_ACCENTS: ['American', 'British']
};

// ============================================
// VALIDATION
// ============================================

function validateEnvironment(options = {}) {
  const required = [];

  if (options.database) {
    if (!env.AIRTABLE_API_KEY) {
      required.push('AIRTABLE_API_KEY');
    }

    if (!env.AIRTABLE_BASE_ID) {
      required.push('AIRTABLE_BASE_ID');
    }
  }

  if (options.authentication) {
    if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
      required.push('JWT_SECRET (minimum 32 characters)');
    }
  }

  if (options.worker) {
    if (!env.WORKER_SECRET || env.WORKER_SECRET.length < 32) {
      required.push('WORKER_SECRET (minimum 32 characters)');
    }
  }

  if (required.length) {
    const error = new Error(
      `Missing or invalid environment variables: ${required.join(', ')}`
    );

    error.statusCode = 500;
    throw error;
  }

  return true;
}

// ============================================
// EXPORTS
// ============================================

module.exports = env;
module.exports.validateEnvironment = validateEnvironment;
