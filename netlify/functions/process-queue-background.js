
const { requireWorkerSecret } = require('../../src/utils/workerAuth');
const { processQueue } = require('../../src/workers/jobWorker');

exports.handler = async (event) => {
  try {
    if (event.httpMethod !== 'POST') {
      return {
        statusCode: 405,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          success: false,
          message: 'Method not allowed.'
        })
      };
    }

    requireWorkerSecret(event);

    const result = await processQueue({
      limit: 1
    });

    console.log('Background queue processing finished:', {
      processed: result.processed
    });

    return {
      statusCode: 200,
      body: JSON.stringify({
        success: true,
        processed: result.processed
      })
    };
  } catch (error) {
    console.error('Background queue worker failed:', error.message);

    return {
      statusCode: error.statusCode || 500,
      body: JSON.stringify({
        success: false,
        message: error.message || 'Worker failed.'
      })
    };
  }
};
