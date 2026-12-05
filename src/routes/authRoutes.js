
'use strict';

const express = require('express');

const router = express.Router();

const {
  register,
  login,
  me
} = require('../controllers/authController');

const {
  protect
} = require('../middleware/auth');

const rateLimit = require('express-rate-limit');

// ============================================
// AUTHENTICATION RATE LIMITER
// ============================================

const authActionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,

  keyGenerator(req) {
  const clientIp = (
    req.get('x-nf-client-connection-ip') ||
    req.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.socket?.remoteAddress ||
    'unknown-client'
  );

  return clientIp;
},
    return clientIp;
  },
  message: {
    success: false,
    message: 'Too many attempts. Please try again later.'
  }
});

// ============================================
// PUBLIC ROUTES
// ============================================

// POST /api/auth/register
router.post(
  '/register',
  authActionLimiter,
  register
);

// POST /api/auth/login
router.post(
  '/login',
  authActionLimiter,
  login
);

// ============================================
// PROTECTED ROUTES
// ============================================

// GET /api/auth/me
router.get(
  '/me',
  protect,
  me
);

// ============================================
// EXPORT
// ============================================

module.exports = router;
