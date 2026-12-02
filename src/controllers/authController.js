
'use strict';

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const { getTable } = require('../config/database');
const env = require('../config/env');

const JWT_ISSUER = 'flow-ai-studio';
const BCRYPT_ROUNDS = 12;

// ============================================
// VALIDATION HELPERS
// ============================================

function normalizeEmail(email) {
  return String(email || '')
    .trim()
    .toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function escapeFormulaString(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function publicUser(record) {
  const fields = record.fields || {};

  return {
    id: record.id,
    name: fields.Name || '',
    email: fields.Email || '',
    role: fields.Role || 'User',
    status: fields.Status || 'Active',
    createdAt: fields.CreatedAt || null
  };
}

function createToken(record) {
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
    throw new Error(
      'JWT_SECRET must contain at least 32 characters.'
    );
  }

  return jwt.sign(
    {
      email: record.fields.Email
    },
    env.JWT_SECRET,
    {
      subject: record.id,
      issuer: JWT_ISSUER,
      expiresIn: env.JWT_EXPIRES_IN || '7d',
      algorithm: 'HS256'
    }
  );
}

function sendError(res, statusCode, message) {
  return res.status(statusCode).json({
    success: false,
    message
  });
}

// ============================================
// FIND USER BY EMAIL
// ============================================

async function findUserByEmail(email) {
  const escapedEmail = escapeFormulaString(email);

  const records = await getTable('USERS')
    .select({
      filterByFormula:
        `LOWER({Email})='${escapedEmail}'`,
      maxRecords: 1
    })
    .firstPage();

  return records[0] || null;
}

// ============================================
// REGISTER
// ============================================

async function register(req, res) {
  try {
    const name = String(req.body?.name || '').trim();
    const email = normalizeEmail(req.body?.email);
    const password = String(req.body?.password || '');

    // Validate name.
    if (name.length < 2 || name.length > 80) {
      return sendError(
        res,
        400,
        'Name must be between 2 and 80 characters.'
      );
    }

    // Validate email.
    if (
      email.length > 254 ||
      !isValidEmail(email)
    ) {
      return sendError(
        res,
        400,
        'Please provide a valid email address.'
      );
    }

    // Validate password.
    if (password.length < 8 || password.length > 128) {
      return sendError(
        res,
        400,
        'Password must be between 8 and 128 characters.'
      );
    }

    // Check for an existing account.
    const existingUser = await findUserByEmail(email);

    if (existingUser) {
      return sendError(
        res,
        409,
        'An account with this email already exists.'
      );
    }

    // Hash password before saving.
    const passwordHash = await bcrypt.hash(
      password,
      BCRYPT_ROUNDS
    );

    const now = new Date().toISOString();

    // Public registration always creates a normal user.
    // Never accept Role or Status from the request body.
    const createdRecords = await getTable('USERS').create([
      {
        fields: {
          Name: name,
          Email: email,
          PasswordHash: passwordHash,
          Role: 'User',
          Status: 'Active',
          CreatedAt: now
        }
      }
    ]);

    const userRecord = createdRecords[0];

    const token = createToken(userRecord);

    return res.status(201).json({
      success: true,
      message: 'Account created successfully.',
      token,
      user: publicUser(userRecord)
    });

  } catch (error) {
    console.error(
      '[AuthController] Registration failed:',
      error.message
    );

    return sendError(
      res,
      500,
      'Unable to create your account right now.'
    );
  }
}

// ============================================
// LOGIN
// ============================================

async function login(req, res) {
  try {
    const email = normalizeEmail(req.body?.email);
    const password = String(req.body?.password || '');

    if (!isValidEmail(email)) {
      return sendError(
        res,
        400,
        'Please provide a valid email address.'
      );
    }

    if (!password || password.length > 128) {
      return sendError(
        res,
        400,
        'Please enter your password.'
      );
    }

    // Find account.
    const userRecord = await findUserByEmail(email);

    if (!userRecord) {
      return sendError(
        res,
        401,
        'Invalid email or password.'
      );
    }

    const fields = userRecord.fields || {};

    // Check account status.
    if (
      String(fields.Status || '').toLowerCase() !== 'active'
    ) {
      return sendError(
        res,
        403,
        'Your account is disabled. Contact support.'
      );
    }

    // Compare password with stored hash.
    const passwordMatches = await bcrypt.compare(
      password,
      fields.PasswordHash || ''
    );

    if (!passwordMatches) {
      return sendError(
        res,
        401,
        'Invalid email or password.'
      );
    }

    // Update last login.
    const updatedRecords = await getTable('USERS').update([
      {
        id: userRecord.id,
        fields: {
          LastLoginAt: new Date().toISOString()
        }
      }
    ]);

    const updatedUser = updatedRecords[0] || userRecord;

    const token = createToken(updatedUser);

    return res.status(200).json({
      success: true,
      message: 'Login successful.',
      token,
      user: publicUser(updatedUser)
    });

  } catch (error) {
    console.error(
      '[AuthController] Login failed:',
      error.message
    );

    return sendError(
      res,
      500,
      'Unable to log in right now.'
    );
  }
}

// ============================================
// GET CURRENT USER
// ============================================

async function me(req, res) {
  if (!req.user) {
    return sendError(
      res,
      401,
      'Authentication required.'
    );
  }

  return res.status(200).json({
    success: true,
    user: {
      id: req.user.id,
      name: req.user.name,
      email: req.user.email,
      role: req.user.role
    }
  });
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  register,
  login,
  me
};
