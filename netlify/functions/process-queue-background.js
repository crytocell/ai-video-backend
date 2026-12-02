
'use strict';

const {
  requireWorkerSecret
} = require('../../src/utils/workerAuth');

const {
  runWorkerCycle
} = require('../../src/workers/workerScheduler');

exports.handler = async function (event) {
  // Only accept POST requests.
  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: {
        'Content-Type': 'application/json',
        'Allow': 'POST'
      },
      body: JSON.stringify({
        success: false,
        message: 'Method not allowed.'
      })
    };
  }

  try {
    // Protect the worker endpoint.
    requireWorkerSecret(event);

    console.log('[NetlifyWorker] Worker cycle requested.');

    // Process one queued job and check active renders.
    const result = await runWorkerCycle({
      monitorLimit: 5
    });

    console.log('[NetlifyWorker] Worker cycle finished.', {
      success: result.success,
      queuedJobProcessed: result.queuedJob?.processed || false,
      renderChecks: result.renderChecks?.length || 0,
      errors: result.errors?.length || 0
    });

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        success: result.success,
        message: 'Worker cycle completed.',
        result
      })
    };

  } catch (error) {
    console.error(
      '[NetlifyWorker] Worker invocation failed:',
      error
    );

    return {
      statusCode: error.statusCode || 500,
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        success: false,
        message: error.message || 'Worker failed.'
      })
    };
  }
};
