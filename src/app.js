
'use strict';

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const env = require('./config/env');
const { checkDatabase } = require('./config/database');

const authRoutes = require('./routes/authRoutes');
const projectRoutes = require('./routes/projectRoutes');
const characterRoutes = require('./routes/characterRoutes');
const sceneRoutes = require('./routes/sceneRoutes');
const assetRoutes = require('./routes/assetRoutes');
const mediaRoutes = require('./routes/mediaRoutes');
const mediaRetrievalRoutes = require('./routes/mediaRetrievalRoutes');
const videoRoutes = require('./routes/videoRoutes');
const voiceRoutes = require('./routes/voiceRoutes');
const gpuRoutes = require('./routes/gpuRoutes');
const adminRoutes = require('./routes/adminRoutes');

const {
  notFound,
  errorHandler
} = require('./middleware/errorHandler');

// ============================================
// INITIALIZE APPLICATION
// ============================================

const app = express();

app.set('trust proxy', 1);

// ============================================
// SECURITY HEADERS
// ============================================

app.use(
  helmet({
    crossOriginResourcePolicy: {
      policy: 'cross-origin'
    }
  })
);

// ============================================
// CORS
// ============================================

const allowedOrigins = [
  process.env.APP_URL,
  'http://localhost:8888',
  'http://localhost:3000',
  'http://localhost:7700'
].filter(Boolean);

app.use(
  cors({
    origin(origin, callback) {
      // Allow server-to-server requests and native clients
      // that do not send an Origin header.
      if (!origin) {
        return callback(null, true);
      }

      if (
        allowedOrigins.includes(origin) ||
        env.NODE_ENV === 'development'
      ) {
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
  })
);

// ============================================
// REQUEST PARSERS
// ============================================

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

// ============================================
// API RATE LIMITING
// ============================================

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
    message: 'Too many authentication attempts. Please try again later.'
  }
});

app.use('/api', apiLimiter);

// ============================================
// ROOT ENDPOINT
// ============================================

app.get('/', (req, res) => {
  res.status(200).json({
    success: true,
    application: 'Flow AI Studio',
    status: 'running',
    version: '1.0.0'
  });
});

// ============================================
// HEALTH ENDPOINTS
// ============================================

app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    application: 'Flow AI Studio',
    status: 'running',
    version: '1.0.0',
    timestamp: new Date().toISOString()
  });
});

app.get('/api/health/database', async (req, res) => {
  try {
    const result = await checkDatabase();

    if (!result.success) {
      return res.status(503).json({
        success: false,
        database: 'Airtable',
        status: 'disconnected',
        message: 'Database connection failed.'
      });
    }

    return res.status(200).json({
      success: true,
      database: 'Airtable',
      status: 'connected'
    });

  } catch (error) {
    console.error(
      '[HealthCheck] Database check failed:',
      error.message
    );

    return res.status(503).json({
      success: false,
      database: 'Airtable',
      status: 'disconnected'
    });
  }
});

// ============================================
// AUTHENTICATION ROUTES
// ============================================

app.use(
  '/api/auth',
  authLimiter,
  authRoutes
);

// ============================================
// PROJECT ROUTES
// ============================================

app.use(
  '/api/projects',
  projectRoutes
);

// ============================================
// CHARACTER ROUTES
// ============================================

app.use(
  '/api/characters',
  characterRoutes
);

// ============================================
// SCENE ROUTES
// ============================================

app.use(
  '/api/scenes',
  sceneRoutes
);

// ============================================
// GENERATED ASSET ROUTES
// ============================================

app.use(
  '/api/assets',
  assetRoutes
);

// ============================================
// MEDIA UPLOAD ROUTES
// ============================================

app.use(
  '/api/media',
  mediaRoutes
);

// ============================================
// MEDIA RETRIEVAL ROUTES
// ============================================

app.use(
  '/api/media',
  mediaRetrievalRoutes
);

// ============================================
// VIDEO GENERATION ROUTES
// ============================================

app.use(
  '/api/videos',
  videoRoutes
);

// ============================================
// VOICE GENERATION ROUTES
// ============================================

app.use(
  '/api/voices',
  voiceRoutes
);

// ============================================
// GPU PROVIDER ROUTES
// ============================================

app.use(
  '/api/gpu',
  gpuRoutes
);

// ============================================
// ADMIN ROUTES
// ============================================

app.use(
  '/api/admin',
  adminRoutes
);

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
