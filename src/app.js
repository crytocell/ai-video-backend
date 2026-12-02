
// src/app.js

// Load environment variables before importing database or services.
require('./config/env');

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const { checkDatabase } = require('./config/database');

// Routes
const authRoutes = require('./routes/authRoutes');
const projectRoutes = require('./routes/projectRoutes');
const characterRoutes = require('./routes/characterRoutes');
const videoRoutes = require('./routes/videoRoutes');
const voiceRoutes = require('./routes/voiceRoutes');
const gpuRoutes = require('./routes/gpuRoutes');
const adminRoutes = require('./routes/adminRoutes');

// Middleware
const { notFound, errorHandler } = require('./middleware/errorHandler');

const app = express();

// Trust Netlify's reverse proxy.
app.set('trust proxy', 1);

// ==================================
// SECURITY
// ==================================

app.use(
  helmet({
    crossOriginResourcePolicy: {
      policy: 'cross-origin'
    }
  })
);

// ==================================
// CORS
// ==================================

const allowedOrigins = [
  process.env.APP_URL,
  'http://localhost:8888',
  'http://localhost:3000',
  'http://127.0.0.1:8888',
  'http://127.0.0.1:3000'
].filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      // Allow server-to-server requests and local tools.
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(
        new Error('Origin is not allowed by CORS')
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
    credentials: true
  })
);

// ==================================
// REQUEST PARSING
// ==================================

app.use(
  express.json({
    limit: '2mb'
  })
);

app.use(
  express.urlencoded({
    extended: true,
    limit: '2mb'
  })
);

// ==================================
// RATE LIMITING
// ==================================

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many requests. Please try again later.'
  }
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many authentication attempts. Try again later.'
  }
});

app.use('/api', apiLimiter);

// ==================================
// BASIC HEALTH ROUTES
// ==================================

app.get('/', (req, res) => {
  res.status(200).json({
    success: true,
    name: 'Flow AI Studio API',
    version: '1.0.0',
    status: 'running'
  });
});

app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    service: 'Flow AI Studio',
    status: 'healthy',
    timestamp: new Date().toISOString()
  });
});

app.get('/api/health/database', async (req, res, next) => {
  try {
    await checkDatabase();

    res.status(200).json({
      success: true,
      database: 'connected'
    });
  } catch (error) {
    next(error);
  }
});

// ==================================
// API ROUTES
// ==================================

app.use('/api/auth', authLimiter, authRoutes);

app.use('/api/projects', projectRoutes);

app.use('/api/characters', characterRoutes);

app.use('/api/videos', videoRoutes);

app.use('/api/voices', voiceRoutes);

app.use('/api/gpu', gpuRoutes);

app.use('/api/admin', adminRoutes);

// ==================================
// ERROR HANDLING
// ==================================

app.use(notFound);

app.use(errorHandler);

module.exports = app;
