
'use strict';

exports.handler = async function () {
  const appUrl = (
    process.env.APP_URL ||
    process.env.URL ||
    ''
  ).replace(/\/+$/, '');

  const workerSecret = process.env.WORKER_SECRET;

  if (!appUrl || !workerSecret) {
    console.error('Missing APP_URL/URL or WORKER_SECRET.');

    return {
      statusCode: 500,
      body: JSON.stringify({
        success: false,
        message: 'Worker schedule configuration is missing.'
      })
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => {
    controller.abort();
  }, 15000);

  try {
    const response = await fetch(
      `${appUrl}/.netlify/functions/process-queue-background`,
      {
        method: 'POST',
        headers: {
          'X-Worker-Secret': workerSecret,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          source: 'scheduled-worker'
        }),
        signal: controller.signal
      }
    );

    if (response.status !== 202 && !response.ok) {
      const responseText = await response.text();

      throw new Error(
        `Worker trigger failed (${response.status}): ${responseText}`
      );
    }

    return {
      statusCode: 200,
      body: JSON.stringify({
        success: true,
        message: 'Background worker triggered.'
      })
    };
  } catch (error) {
    console.error('Scheduled worker trigger failed:', error);

    return {
      statusCode: 500,
      body: JSON.stringify({
        success: false,
        message: error.message || 'Unable to trigger worker.'
      })
    };
  } finally {
    clearTimeout(timeout);
  }
};
