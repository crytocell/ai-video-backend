
'use strict';

const crypto = require('crypto');
const env = require('../config/env');

function getHeader(event, name) {
  const headers = event?.headers || {};
  const target = name.toLowerCase();

  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      return String(value || '').trim();
    }
  }

  return '';
}

function unauthorized(message = 'Worker authentication required.') {
  const error = new Error(message);
  error.statusCode = 401;
  return error;
}

function safeCompare(provided, expected) {
  const providedBuffer = Buffer.from(provided, 'utf8');
  const expectedBuffer = Buffer.from(expected, 'utf8');

  if (providedBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(
    providedBuffer,
    expectedBuffer
  );
}

function requireWorkerSecret(event) {
  const expectedSecret = String(
    env.WORKER_SECRET || ''
  ).trim();

  if (!expectedSecret) {
    const error = new Error(
      'WORKER_SECRET is not configured on the server.'
    );

    error.statusCode = 500;
    throw error;
  }

  const providedSecret = getHeader(
    event,
    'x-worker-secret'
  );

  if (!providedSecret) {
    throw unauthorized();
  }

  if (!safeCompare(providedSecret, expectedSecret)) {
    throw unauthorized('Invalid worker authentication.');
  }

  return true;
}

module.exports = {
  getHeader,
  requireWorkerSecret
};
