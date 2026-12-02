
const rateLimit = require('express-rate-limit');

const standardOptions = {
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      message: 'Too many requests. Please try again later.'
    });
  }
};

const apiLimiter = rateLimit({
  ...standardOptions,
  windowMs: 15 * 60 * 1000,
  limit: 200
});

const authLimiter = rateLimit({
  ...standardOptions,
  windowMs: 15 * 60 * 1000,
  limit: 15,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      message: 'Too many authentication attempts. Please try again later.'
    });
  }
});

const generationLimiter = rateLimit({
  ...standardOptions,
  windowMs: 60 * 60 * 1000,
  limit: 10,
  handler: (req, res) => {
    res.status(429).json({
      success: false,
      message: 'You have reached the generation request limit. Please try again later.'
    });
  }
});

module.exports = {
  apiLimiter,
  authLimiter,
  generationLimiter
};
