
const { requireWorkerSecret } = require('../../src/utils/workerAuth');
const { runCleanup } = require('../../src/workers/cleanupWorker');

exports.handler = async event => {
  try {
    if (event.httpMethod !== 'POST') {
      return {
        statusCode: 405,
        body: JSON.stringify({
          success: false,
          message: 'Method not allowed.'
        })
      };
    }

    requireWorkerSecret(event);

    const result = await runCleanup();

    console.log('Flow AI Studio cleanup completed:', {
      recoveredProcessingJobs: result.recoveredProcessingJobs,
      expiredQueuedJobs: result.expiredQueuedJobs
    });

    return {
      statusCode: 200,
      body: JSON.stringify(result)
    };
  } catch (error) {
    console.error('Cleanup worker failed:', error.message);

    return {
      statusCode: error.statusCode || 500,
      body: JSON.stringify({
        success: false,
        message: error.message || 'Cleanup failed.'
      })
    };
  }
};
