
'use strict';

const {
  requireWorkerSecret
} = require('../../src/utils/workerAuth');

const {
  runWorkerCycle
} = require('../../src/workers/workerScheduler');

exports.handler = async function (event) {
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
    requireWorkerSecret(event);

    const result = await runWorkerCycle({
      monitorLimit: 5
    });

    if (result && result.skipped) {
      return {
        statusCode: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store'
        },
        body: JSON.stringify({
          success: true,
          skipped: true,
          message: 'Worker cycle skipped because another worker is active.'
        })
      };
    }

    const success = Boolean(result && result.success);

    return {
      statusCode: success ? 200 : 500,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      },
      body: JSON.stringify({
        success,
        message: success
          ? 'Worker cycle completed.'
          : 'Worker cycle completed with errors.',
        result
      })
    };
  } catch (error) {
    const statusCode = error.statusCode || 500;

    console.error('Background worker error:', error.message);

    return {
      statusCode,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      },
      body: JSON.stringify({
        success: false,
        message: statusCode === 401
          ? 'Worker authentication failed.'
          : 'Worker execution failed.'
      })
    };
  }
};
