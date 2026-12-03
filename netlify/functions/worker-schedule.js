
'use strict';

const env = require('../../src/config/env');

exports.handler = async function () {
  try {
    const appUrl = String(env.APP_URL || '').replace(/\/+$/, '');
    const workerSecret = String(env.WORKER_SECRET || '');

    if (!appUrl || !workerSecret) {
      throw new Error(
        'APP_URL or WORKER_SECRET is not configured.'
      );
    }

    const endpoint =
      `${appUrl}/.netlify/functions/process-queue-background`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'X-Worker-Secret': workerSecret,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        source: 'scheduled-worker'
      }),
      signal: AbortSignal.timeout(15000)
    });

    if (response.status !== 202) {
      throw new Error(
        `Background worker invocation returned HTTP ${response.status}.`
      );
    }

    console.log('Background worker successfully triggered.');

    return {
      statusCode: 200,
      body: JSON.stringify({
        success: true,
        message: 'Worker triggered.'
      })
    };
  } catch (error) {
    console.error(
      'Scheduled worker failed:',
      error.message
    );

    return {
      statusCode: 500,
      body: JSON.stringify({
        success: false,
        message: 'Unable to trigger background worker.'
      })
    };
  }
};
