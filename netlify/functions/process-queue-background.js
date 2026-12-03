
'use strict';

const {
  runWorkerCycle
} = require('../../src/workers/workerScheduler');

const {
  requireWorkerSecret
} = require('../../src/utils/workerAuth');

exports.handler = async (event) => {
  // Only POST requests are accepted.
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

  // Protect the worker endpoint.
  const authResult = requireWorkerSecret(event);

  if (!authResult || authResult.success === false) {
    return {
      statusCode: 401,
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        success: false,
        message: 'Unauthorized worker request.'
      })
    };
  }

  try {
    const result = await runWorkerCycle({
      monitorLimit: 5
    });

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      },
      body: JSON.stringify(result)
    };
  } catch (error) {
    console.error(
      '[ProcessQueueBackground]',
      error
    );

    return {
      statusCode: 500,
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        success: false,
        message: 'Worker cycle failed.'
      })
    };
  }
};
