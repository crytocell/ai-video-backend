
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
        'Allow': 'POST',
        'Cache-Control': 'no-store'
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

    return {
      statusCode: result.success === false ? 500 : 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      },
      body: JSON.stringify(result)
    };

  } catch (error) {
    console.error(
      'Background worker cycle failed:',
      error
    );

    return {
      statusCode: error.statusCode || 500,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store'
      },
      body: JSON.stringify({
        success: false,
        message: error.statusCode === 401
          ? 'Unauthorized worker request.'
          : 'Worker cycle failed.'
      })
    };
  }
};
