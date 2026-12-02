
'use strict';

const serverless = require('serverless-http');
const app = require('../../src/app');

// ============================================
// NETLIFY SERVERLESS HANDLER
// ============================================

const handler = serverless(app, {
  basePath: '/.netlify/functions/api'
});

// ============================================
// FUNCTION ENTRY POINT
// ============================================

exports.handler = async (event, context) => {
  try {
    return await handler(event, context);

  } catch (error) {
    console.error(
      '[Netlify API] Function error:',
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
        message: 'An unexpected server error occurred.'
      })
    };
  }
};
