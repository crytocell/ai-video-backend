
'use strict';

const crypto = require('crypto');

function verifyWorkerSecret(providedSecret) {
  const expectedSecret = process.env.WORKER_SECRET;

  if (
    typeof expectedSecret !== 'string' ||
    expectedSecret.length < 32 ||
    typeof providedSecret !== 'string'
  ) {
    return false;
  }

  const expectedBuffer = Buffer.from(expectedSecret, 'utf8');
  const providedBuffer = Buffer.from(providedSecret, 'utf8');

  if (expectedBuffer.length !== providedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(
    expectedBuffer,
    providedBuffer
  );
}

function requireWorkerSecret(event) {
  const headers = event?.headers || {};

  const providedSecret =
    headers['x-worker-secret'] ||
    headers['X-Worker-Secret'];

  if (!verifyWorkerSecret(providedSecret)) {
    const error = new Error('Worker authentication failed.');
    error.statusCode = 401;
    throw error;
  }

  return true;
}

module.exports = {
  verifyWorkerSecret,
  requireWorkerSecret
};
