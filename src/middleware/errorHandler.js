
function notFound(req, res, next) {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`
  });
}

function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  let statusCode =
    error.statusCode ||
    error.status ||
    500;

  if (!Number.isInteger(statusCode) || statusCode < 400 || statusCode > 599) {
    statusCode = 500;
  }

  let message = error.message || 'An unexpected server error occurred.';

  if (error.name === 'ValidationError') {
    statusCode = 400;
  }

  if (error.name === 'CastError') {
    statusCode = 400;
    message = 'Invalid identifier.';
  }

  if (error.code === 'LIMIT_FILE_SIZE') {
    statusCode = 413;
    message = 'The uploaded file is too large.';
  }

  if (error.name === 'MulterError') {
    statusCode = 400;
    message = 'There was a problem with the uploaded file.';
  }

  if (statusCode >= 500) {
    console.error('[API ERROR]', {
      message: error.message,
      name: error.name,
      path: req.originalUrl,
      method: req.method
    });

    message = 'An internal server error occurred. Please try again later.';
  }

  return res.status(statusCode).json({
    success: false,
    message
  });
}

module.exports = {
  notFound,
  errorHandler
};
