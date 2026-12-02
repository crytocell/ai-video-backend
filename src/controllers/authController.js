
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { z } = require('zod');

const { getTable } = require('../config/database');
const env = require('../config/env');

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(128)
});

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128)
});

const findUserByEmail = async (email) => {
  const escapedEmail = email
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');

  const records = await getTable('USERS')
    .select({
      filterByFormula:
        `LOWER({Email}) = "${escapedEmail}"`,
      maxRecords: 1
    })
    .firstPage();

  return records[0] || null;
};

const publicUser = (record) => ({
  id: record.id,
  name: record.get('Name'),
  email: record.get('Email'),
  role: record.get('Role'),
  status: record.get('Status')
});

const createToken = (record) => {
  return jwt.sign(
    {
      sub: record.id
    },
    env.JWT_SECRET,
    {
      expiresIn: env.JWT_EXPIRES_IN,
      issuer: 'flow-ai-studio'
    }
  );
};

// REGISTER
exports.register = async (req, res) => {
  try {
    const parsed = registerSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: 'Invalid registration information',
        errors: parsed.error.issues.map(issue => ({
          field: issue.path.join('.'),
          message: issue.message
        }))
      });
    }

    const name = parsed.data.name;
    const email = parsed.data.email.toLowerCase();
    const password = parsed.data.password;

    const existing = await findUserByEmail(email);

    if (existing) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email already exists'
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const record = await getTable('USERS').create({
      Name: name,
      Email: email,
      PasswordHash: passwordHash,
      Role: 'User',
      Status: 'Active',
      CreatedAt: new Date().toISOString()
    });

    const token = createToken(record);

    return res.status(201).json({
      success: true,
      message: 'Account created successfully',
      token,
      user: publicUser(record)
    });

  } catch (error) {
    console.error('Registration error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to create account right now'
    });
  }
};

// LOGIN
exports.login = async (req, res) => {
  try {
    const parsed = loginSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid email and password'
      });
    }

    const email = parsed.data.email.toLowerCase();
    const password = parsed.data.password;

    const record = await findUserByEmail(email);

    if (!record) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password'
      });
    }

    const passwordHash = record.get('PasswordHash');

    const validPassword = await bcrypt.compare(
      password,
      passwordHash || ''
    );

    if (!validPassword) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password'
      });
    }

    if (record.get('Status') !== 'Active') {
      return res.status(403).json({
        success: false,
        message: 'Your account is not active'
      });
    }

    await getTable('USERS').update(record.id, {
      LastLoginAt: new Date().toISOString()
    });

    const token = createToken(record);

    return res.json({
      success: true,
      message: 'Login successful',
      token,
      user: publicUser(record)
    });

  } catch (error) {
    console.error('Login error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to log in right now'
    });
  }
};

// CURRENT USER
exports.me = async (req, res) => {
  return res.json({
    success: true,
    user: req.user
  });
};
