
'use strict';

const jwt = require('jsonwebtoken');

const env = require('../config/env');
const { getTable } = require('../config/database');

const JWT_ISSUER = 'flow-ai-studio';

// ============================================
// AUTHENTICATION ERROR RESPONSE
// ============================================

function sendAuthError(res, statusCode, message) {
  return res.status(statusCode).json({
    success: false,
    message
  });
}

// ============================================
// GET AUTHORIZATION TOKEN
// ============================================

function getToken(req) {
  const authorization =
    req.headers.authorization ||
    req.headers.Authorization;

  if (!authorization) {
    return null;
  }

  const parts = authorization.trim().split(/\s+/);

  if (
    parts.length !== 2 ||
    parts[0].toLowerCase() !== 'bearer' ||
    !parts[1]
  ) {
    return null;
  }

  return parts[1];
}

// ============================================
// PROTECT USER ROUTES
// ============================================

async function protect(req, res, next) {
  try {
    if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
      console.error(
        '[Auth] JWT_SECRET is missing or too short.'
      );

      return sendAuthError(
        res,
        500,
        'Authentication service is not configured.'
      );
    }

    const token = getToken(req);

    if (!token) {
      return sendAuthError(
        res,
        401,
        'Authentication required. Please log in.'
      );
    }

    // Verify JWT signature, issuer and expiration.
    let decoded;

    try {
      decoded = jwt.verify(
        token,
        env.JWT_SECRET,
        {
          issuer: JWT_ISSUER,
          algorithms: ['HS256']
        }
      );

    } catch (error) {
      if (error.name === 'TokenExpiredError') {
        return sendAuthError(
          res,
          401,
          'Your session has expired. Please log in again.'
        );
      }

      console.error(
        '[Auth] JWT verification failed:',
        error.message
      );

      return sendAuthError(
        res,
        401,
        'Invalid authentication token.'
      );
    }

    if (
      !decoded ||
      typeof decoded.sub !== 'string' ||
      !decoded.sub.trim()
    ) {
      return sendAuthError(
        res,
        401,
        'Invalid authentication token.'
      );
    }

    // ========================================
    // LOOK UP USER IN AIRTABLE
    // ========================================

    let userRecord;

    try {
      userRecord = await getTable('Users').find(
        decoded.sub
      );

    } catch (error) {
      if (
        error.statusCode === 404 ||
        error.error === 'NOT_FOUND' ||
        error.status === 404
      ) {
        return sendAuthError(
          res,
          401,
          'Your account could not be found.'
        );
      }

      throw error;
    }

    const fields = userRecord.fields || {};

    // ========================================
    // CHECK ACCOUNT STATUS
    // ========================================

    if (
      String(fields.Status || '').toLowerCase() !== 'active'
    ) {
      return sendAuthError(
        res,
        403,
        'Your account is disabled. Contact support.'
      );
    }

    // ========================================
    // ATTACH AUTHENTICATED USER
    // ========================================

    req.user = {
      id: userRecord.id,
      name: fields.Name || '',
      email: fields.Email || '',
      role: String(fields.Role || 'user').toLowerCase()
    };

    return next();

  } catch (error) {
    console.error(
      '[Auth] Authentication middleware error:',
      error.message
    );

    return sendAuthError(
      res,
      500,
      'Unable to verify your account right now.'
    );
  }
}

// ============================================
// ADMIN-ONLY ROUTES
// ============================================

function adminOnly(req, res, next) {
  if (!req.user) {
    return sendAuthError(
      res,
      401,
      'Authentication required.'
    );
  }

  if (
    String(req.user.role || '').toLowerCase() !== 'admin'
  ) {
    return sendAuthError(
      res,
      403,
      'Administrator access required.'
    );
  }

  return next();
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  protect,
  adminOnly
};
