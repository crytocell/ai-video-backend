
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

  const provided = Buffer.from(providedSecret);
  const expected = Buffer.from(expectedSecret);

  if (provided.length !== expected.length) {
    return false;
  }

  return crypto.timingSafeEqual(provided, expected);
}

function requireWorkerSecret(event) {
  const headers = event && event.headers
    ? event.headers
    : {};

  const providedSecret =
    headers['x-worker-secret'] ||
    headers['X-Worker-Secret'] ||
    '';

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
