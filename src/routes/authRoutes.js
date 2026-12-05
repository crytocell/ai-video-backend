
'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');

const router = express.Router();

const {
  register,
  login,
  me
} = require('../controllers/authController');

const {
  protect
} = require('../middleware/auth');

// ============================================
// AUTHENTICATION RATE LIMITER
// ============================================

const authActionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,

  keyGenerator(req) {
    return (
      req.get('x-nf-client-connection-ip') ||
      req.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      req.socket?.remoteAddress ||
      'unknown-client'
    );
  },

  message: {
    success: false,
    message: 'Too many attempts. Please try again later.'
  }
});

// ============================================
// PUBLIC ROUTES
// ============================================

router.post(
  '/register',
  authActionLimiter,
  register
);

router.post(
  '/login',
  authActionLimiter,
  login
);

// ============================================
// PROTECTED ROUTES
// ============================================

router.get(
  '/me',
  protect,
  me
);

// ============================================
// EXPORT
// ============================================

module.exports = router;
