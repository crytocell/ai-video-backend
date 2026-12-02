
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const { checkDatabase } = require('./config/database');
const authRoutes = require('./routes/authRoutes');
app.use('/api/videos', videoRoutes);
const app = express();
const videoRoutes = require('./routes/videoRoutes');
app.set('trust proxy', 1);

app.use(helmet());

app.use(cors({
  origin: process.env.APP_URL || '*',
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With'
  ]
}));

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({
  extended: true,
  limit: '2mb'
}));

app.use('/api', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false
}));

app.use('/api/auth', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false
}));

app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    application: 'Flow AI Studio',
    status: 'running',
    version: '1.0.0'
  });
});

app.get('/api/health/database', async (req, res) => {
  try {
    const result = await checkDatabase();

    res.json({
      success: true,
      database: result
    });
  } catch (error) {
    console.error('Database check failed:', error.message);

    res.status(503).json({
      success: false,
      message: 'Database connection failed'
    });
  }
});

app.use('/api/auth', authRoutes);

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'API endpoint not found'
  });
});

app.use((error, req, res, next) => {
  console.error('API error:', error.message);

  res.status(error.status || 500).json({
    success: false,
    message: 'An unexpected server error occurred'
  });
});

module.exports = app;
