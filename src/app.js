
'use strict';

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const env = require('./config/env');
const { checkDatabase } = require('./config/database');

// ============================================
// ROUTES
// ============================================

const authRoutes = require('./routes/authRoutes');
const projectRoutes = require('./routes/projectRoutes');
const characterRoutes = require('./routes/characterRoutes');
const scriptRoutes = require('./routes/scriptRoutes');
const videoRoutes = require('./routes/videoRoutes');
const voiceRoutes = require('./routes/voiceRoutes');
const gpuRoutes = require('./routes/gpuRoutes');
const adminRoutes = require('./routes/adminRoutes');

// ============================================
// ERROR HANDLERS
// ============================================

const {
  notFound,
  errorHandler
} = require('./middleware/errorHandler');

// ============================================
// APP INITIALIZATION
// ============================================

const app = express();

app.set('trust proxy', 1);

// ============================================
// CORS CONFIGURATION
// ============================================

const allowedOrigins = [
  process.env.APP_URL,
  'http://localhost:8888',
  'http://localhost:3000',
  'http://localhost:7700',
  'http://127.0.0.1:8888',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:7700'
].filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    // Allow server-to-server and local non-browser requests.
    if (!origin) {
      return callback(null, true);
    }

    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(
      new Error('Origin not allowed by CORS.')
    );
  },

  methods: [
    'GET',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'OPTIONS'
  ],

  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'X-Worker-Secret'
  ],

  credentials: true,
  optionsSuccessStatus: 204
}));

// ============================================
// SECURITY
// ============================================

app.use(helmet({
  crossOriginResourcePolicy: {
    policy: 'cross-origin'
  }
}));

// ============================================
// BODY PARSING
// ============================================

app.use(express.json({
  limit: '2mb'
}));

app.use(express.urlencoded({
  extended: true,
  limit: '2mb'
}));

// ============================================
// GENERAL API RATE LIMIT
// ============================================

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  standardHeaders: true,
  legacyHeaders: false,

  message: {
    success: false,
    message: 'Too many requests. Please try again later.'
  }
});

app.use('/api', apiLimiter);

// ============================================
// ROOT
// ============================================

app.get('/', (req, res) => {
  res.status(200).json({
    success: true,
    name: 'Flow AI Studio API',
    version: '1.0.0',
    status: 'Running'
  });
});

// ============================================
// HEALTH CHECK
// ============================================

app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    status: 'healthy',
    service: 'Flow AI Studio API',
    timestamp: new Date().toISOString()
  });
});

// ============================================
// DATABASE HEALTH CHECK
// ============================================

app.get('/api/health/database', async (req, res, next) => {
  try {
    await checkDatabase();

    res.status(200).json({
      success: true,
      database: 'connected',
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    next(error);
  }
});

// ============================================
// API ROUTES
// ============================================

app.use('/api/auth', authRoutes);

app.use('/api/projects', projectRoutes);

app.use('/api/characters', characterRoutes);

app.use('/api/scripts', scriptRoutes);

app.use('/api/videos', videoRoutes);

app.use('/api/voices', voiceRoutes);

app.use('/api/gpu', gpuRoutes);

app.use('/api/admin', adminRoutes);

// ============================================
// 404 HANDLER
// ============================================

app.use(notFound);

// ============================================
// GLOBAL ERROR HANDLER
// ============================================

app.use(errorHandler);

// ============================================
// EXPORT
// ============================================

module.exports = app;
