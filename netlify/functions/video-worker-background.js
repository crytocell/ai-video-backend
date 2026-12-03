
'use strict';

const {
  runWorkerCycle
} = require('../../src/workers/workerScheduler');

const {
  requireWorkerSecret
} = require('../../src/utils/workerAuth');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: {
        'Content-Type': 'application/json',
        Allow: 'POST'
      },
      body: JSON.stringify({
        success: false,
        message: 'Method not allowed.'
      })
    };
  }

  try {
    requireWorkerSecret(event);

    // Run the coordinated worker cycle.
    const result = await runWorkerCycle({
      monitorLimit: 5
    });

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      },
      body: JSON.stringify({
        success: result?.success !== false,
        message: 'Video worker cycle completed.',
        result
      })
    };
  } catch (error) {
    console.error(
      '[VideoWorkerBackground]',
      error
    );

    return {
      statusCode: error.statusCode || 500,
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        success: false,
        message: error.statusCode === 401
          ? 'Unauthorized worker request.'
          : 'Video worker execution failed.'
      })
    };
  }
};
