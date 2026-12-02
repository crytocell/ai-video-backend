
// netlify/functions/video-worker-background.js

const {
  processVideoJob
} = require('../../src/services/videoGeneration');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      body: 'Method not allowed'
    };
  }

  const suppliedSecret =
    event.headers?.['x-worker-secret'] ||
    event.headers?.['X-Worker-Secret'];

  const expectedSecret = process.env.WORKER_SECRET;

  if (
    !expectedSecret ||
    !suppliedSecret ||
    suppliedSecret !== expectedSecret
  ) {
    return {
      statusCode: 401,
      body: 'Unauthorized'
    };
  }

  let body;

  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return {
      statusCode: 400,
      body: 'Invalid JSON'
    };
  }

  if (!body.jobId) {
    return {
      statusCode: 400,
      body: 'Missing jobId'
    };
  }

  await processVideoJob(body.jobId);

  return {
    statusCode: 200,
    body: JSON.stringify({
      success: true
    })
  };
};
