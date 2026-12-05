'use strict';

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const env = require('./config/env');
const { checkDatabase } = require('./config/database');

// ==========================================
// ROUTES
// ==========================================
const authRoutes = require('./routes/authRoutes');
const projectRoutes = require('./routes/projectRoutes');
const characterRoutes = require('./routes/characterRoutes');
const sceneRoutes = require('./routes/sceneRoutes');
const scriptRoutes = require('./routes/scriptRoutes');
const videoRoutes = require('./routes/videoRoutes');
const voiceRoutes = require('./routes/voiceRoutes');
const gpuRoutes = require('./routes/gpuRoutes');
const adminRoutes = require('./routes/adminRoutes');
const assetRoutes = require('./routes/assetRoutes');
const mediaRoutes = require('./routes/mediaRoutes');
const mediaRetrievalRoutes = require('./routes/mediaRetrievalRoutes');

// ==========================================
// MIDDLEWARE
// ==========================================
const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');

const allowedOrigins = [
  env.APP_URL,
  'http://localhost:8888',
  'http://localhost:3000',
  'http://localhost:7700',
  'http://127.0.0.1:8888',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:7700'
].filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    if (!origin) {
      return callback(null, true);
    }
    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Origin not allowed by CORS.'));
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
}));

app.use(helmet({
  crossOriginResourcePolicy: {
    policy: 'cross-origin'
  }
}));

app.use(express.json({
  limit: '2mb'
}));

app.use(express.urlencoded({
  extended: true,
  limit: '2mb'
}));

// ==========================================
// RATE LIMITING
// ==========================================
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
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
    message: 'Too many requests. Please try again later.'
  }
});

app.use('/api', apiLimiter);

// ==========================================
// ROOT
// ==========================================
app.get('/', (req, res) => {
  res.status(200).json({
    success: true,
    name: 'Flow AI Studio API',
    version: '1.0.0',
    status: 'running',
    mode: 'free',
    endpoints: {
      health: '/api/health',
      database: '/api/health/database'
    }
  });
});

// ==========================================
// HEALTH CHECK
// ==========================================
app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    status: 'healthy',
    service: 'Flow AI Studio API',
    environment: env.NODE_ENV,
    timestamp: new Date().toISOString()
  });
});

// ==========================================
// DATABASE HEALTH CHECK
// ==========================================
app.get('/api/health/database', async (req, res, next) => {
  try {
    await checkDatabase();
    return res.status(200).json({
      success: true,
      database: 'connected'
    });
  } catch (error) {
    return res.status(503).json({
      success: false,
      database: 'unavailable',
      message: 'Database connection check failed.'
    });
  }
});

// ==========================================
// AUTHENTICATION
// ==========================================
app.use('/api/auth', authRoutes);

// ==========================================
// PROJECTS
// ==========================================
app.use('/api/projects', projectRoutes);

// ==========================================
// CHARACTERS
// ==========================================
app.use('/api/characters', characterRoutes);

// ==========================================
// SCENES
// ==========================================
app.use('/api/scenes', sceneRoutes);

// ==========================================
// SCRIPT GENERATION
// ==========================================
app.use('/api/scripts', scriptRoutes);

// ==========================================
// VIDEO GENERATION
// ==========================================
app.use('/api/videos', videoRoutes);

// ==========================================
// VOICE GENERATION
// ==========================================
app.use('/api/voices', voiceRoutes);

// ==========================================
// GPU PROVIDERS
// ==========================================
app.use('/api/gpu', gpuRoutes);

// ==========================================
// GENERATED ASSETS
// ==========================================
app.use('/api/assets', assetRoutes);

// ==========================================
// MEDIA UPLOAD AND MANAGEMENT
// ==========================================
app.use('/api/media', mediaRoutes);

// ==========================================
// PRIVATE MEDIA RETRIEVAL
// ==========================================
app.use('/api/media', mediaRetrievalRoutes);

// ==========================================
// ADMINISTRATION
// ==========================================
app.use('/api/admin', adminRoutes);

// ==========================================
// RENDER WORKER HEALTH CHECK
// ==========================================
app.get('/api/health/render-worker', async (req, res) => {
  try {
    const workerUrl = String(
      env.RENDER_WORKER_URL ||
      process.env.RENDER_WORKER_URL ||
      ''
    ).trim().replace(/\/+$/, '');

    if (!workerUrl) {
      return res.status(503).json({
        success: false,
        worker: 'not_configured'
      });
    }

    const response = await fetch(
      `${workerUrl}/health`,
      {
        method: 'GET',
        signal: AbortSignal.timeout(15000)
      }
    );

    const data = await response.json();

    if (!response.ok || data.success !== true) {
      return res.status(502).json({
        success: false,
        worker: 'unhealthy'
      });
    }

    return res.status(200).json({
      success: true,
      worker: 'connected',
      service: data.service,
      status: data.status
    });

  } catch (error) {
    return res.status(502).json({
      success: false,
      worker: 'unreachable',
      message: 'Render worker connection failed.'
    });
  }
});
// ==========================================
// WORKER CRON TRIGGER
// ==========================================
app.post('/api/cron/worker', async (req, res) => {
  try {
    const workerSecret = req.headers['x-worker-secret'];
    // Ensure this matches the WORKER_SECRET in your env variables
    if (!workerSecret || workerSecret !== process.env.WORKER_SECRET) {
      return res.status(401).json({ success: false, message: 'Unauthorized.' });
    }

    const { runWorkerCycle } = require('./workers/workerScheduler');
    const result = await runWorkerCycle();
    
    return res.status(200).json({ success: true, result });
  } catch (error) {
    console.error('Cron Worker Error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
});
// ==========================================
// 404 HANDLER
// ==========================================
app.use((req, res) => {
  return res.status(404).json({
    success: false,
    message: 'API endpoint not found.',
    path: req.originalUrl
  });
});

// ==========================================
// GLOBAL ERROR HANDLER
// ==========================================
app.use((error, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }
  const statusCode = error.status || error.statusCode || 500;
  if (statusCode >= 500) {
    console.error('API Error:', error);
  }
  return res.status(statusCode).json({
    success: false,
    message: statusCode >= 500
      ? 'An unexpected server error occurred.'
      : error.message || 'Request failed.'
  });
});

// ==========================================
// EXPORT
// ==========================================
module.exports = app;