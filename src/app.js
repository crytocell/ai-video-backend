
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const { checkDatabase } = require('./config/database');

const authRoutes = require('./routes/authRoutes');
const videoRoutes = require('./routes/videoRoutes');
const gpuRoutes = require('./routes/gpuRoutes');

const app = express();

app.set('trust proxy', 1);

// Security
app.use(helmet());

// CORS
app.use(cors({
  origin: process.env.APP_URL || '*',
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
    'X-Requested-With'
  ]
}));

// Request body parsing
app.use(express.json({
  limit: '2mb'
}));

app.use(express.urlencoded({
  extended: true,
  limit: '2mb'
}));

// General API rate limiting
app.use('/api', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false
}));

// Authentication rate limiting
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false
});

// Health check
app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    application: 'Flow AI Studio',
    status: 'running',
    version: '1.0.0'
  });
});

// Database health check
app.get('/api/health/database', async (req, res) => {
  try {
    const result = await checkDatabase();

    res.status(200).json({
      success: true,
      database: result
    });
  } catch (error) {
    console.error(
      'Database check failed:',
      error.message
    );

    res.status(503).json({
      success: false,
      message: 'Database connection failed'
    });
  }
});

// Authentication routes
app.use('/api/auth', authLimiter, authRoutes);

// Video generation routes
app.use('/api/videos', videoRoutes);

// GPU provider management routes
app.use('/api/gpu', gpuRoutes);

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'API endpoint not found'
  });
});

// Global error handler
app.use((error, req, res, next) => {
  console.error('API error:', error.message);

  if (res.headersSent) {
    return next(error);
  }

  res.status(error.status || 500).json({
    success: false,
    message: error.status && error.status < 500
      ? error.message
      : 'An unexpected server error occurred'
  });
});

module.exports = app;
