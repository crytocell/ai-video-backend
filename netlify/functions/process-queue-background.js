
'use strict';

const {
  requireWorkerSecret
} = require('../../src/utils/workerAuth');

const {
  runWorkerCycle
} = require('../../src/workers/workerScheduler');

// ============================================
// RESPONSE HELPER
// ============================================

function response(statusCode, data) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    },
    body: JSON.stringify(data)
  };
}

// ============================================
// BACKGROUND WORKER HANDLER
// ============================================

exports.handler = async function (event) {
  // Only POST requests are accepted.
  if (event.httpMethod !== 'POST') {
    return response(405, {
      success: false,
      message: 'Method not allowed.'
    });
  }

  // ========================================
  // AUTHENTICATION
  // ========================================

  try {
    await requireWorkerSecret(event);

  } catch (error) {
    console.error(
      '[BackgroundWorker] Authentication failed:',
      error.message
    );

    return response(
      error.statusCode || 401,
      {
        success: false,
        message: error.message || 'Unauthorized.'
      }
    );
  }

  // ========================================
  // RUN WORKER CYCLE
  // ========================================

  try {
    console.log(
      '[BackgroundWorker] Starting worker cycle.'
    );

    const result = await runWorkerCycle({
      monitorLimit: 5
    });

    console.log(
      '[BackgroundWorker] Worker cycle finished:',
      JSON.stringify(result)
    );

    // Netlify background functions use HTTP 202.
    return response(202, {
      success: true,
      message: 'Worker cycle accepted.',
      result
    });

  } catch (error) {
    console.error(
      '[BackgroundWorker] Worker cycle failed:',
      error
    );

    return response(
      error.statusCode || 500,
      {
        success: false,
        message: 'The background worker encountered an error.'
      }
    );
  }
};
