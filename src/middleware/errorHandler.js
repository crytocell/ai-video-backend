
'use strict';

const multer = require('multer');

// ============================================
// 404 NOT FOUND HANDLER
// ============================================

function notFound(req, res, next) {
  const error = new Error(
    `Route not found: ${req.method} ${req.originalUrl}`
  );

  error.statusCode = 404;

  next(error);
}

// ============================================
// ERROR STATUS
// ============================================

function getErrorStatus(error) {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return 413;
    }

    return 400;
  }

  const status = Number(
    error.statusCode || error.status
  );

  if (
    Number.isInteger(status) &&
    status >= 400 &&
    status <= 599
  ) {
    return status;
  }

  return 500;
}

// ============================================
// GLOBAL ERROR HANDLER
// ============================================

function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  const statusCode = getErrorStatus(error);

  const isProduction =
    process.env.NODE_ENV === 'production';

  // Log useful server-side details.
  console.error('[Application Error]', {
    method: req.method,
    path: req.originalUrl,
    statusCode,
    message: error.message,
    stack: isProduction ? undefined : error.stack
  });

  let message = 'An unexpected server error occurred.';

  if (statusCode === 400) {
    message = error.message || 'Invalid request.';
  } else if (statusCode === 401) {
    message = error.message || 'Authentication required.';
  } else if (statusCode === 403) {
    message = error.message || 'Access denied.';
  } else if (statusCode === 404) {
    message = error.message || 'Resource not found.';
  } else if (statusCode === 413) {
    message = 'The uploaded file or request is too large.';
  } else if (statusCode === 429) {
    message = 'Too many requests. Please try again later.';
  } else if (statusCode >= 500 && !isProduction) {
    message = error.message || message;
  }

  return res.status(statusCode).json({
    success: false,
    message,
    ...(error.code && !isProduction
      ? { code: error.code }
      : {})
  });
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  notFound,
  errorHandler
};
