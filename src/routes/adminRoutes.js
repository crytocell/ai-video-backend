
'use strict';

const router = require('express').Router();

const {
  getDashboard,
  getUsers,
  getUser,
  updateUserStatus,
  getJobs,
  getJob,
  getProviders
} = require('../controllers/adminController');

const {
  protect,
  adminOnly
} = require('../middleware/auth');

const renderWorker = require('../providers/video/renderWorker');

// Every admin endpoint requires authentication and admin privileges.
router.use(protect);
router.use(adminOnly);

// Dashboard
router.get('/dashboard', getDashboard);

// Users
router.get('/users', getUsers);
router.get('/users/:userId', getUser);
router.patch('/users/:userId/status', updateUserStatus);

// Jobs
router.get('/jobs', getJobs);
router.get('/jobs/:jobId', getJob);

// Providers
router.get('/providers', getProviders);

// Render worker connection test
router.get('/render-worker/health', async (req, res) => {
  try {
    const baseUrl =
      process.env.RENDER_WORKER_URL ||
      process.env.VIDEO_RENDER_WORKER_URL;

    if (!baseUrl) {
      return res.status(503).json({
        success: false,
        worker: 'not_configured'
      });
    }

    const response = await fetch(
      `${String(baseUrl).trim().replace(/\/+$/, '')}/health`,
      {
        method: 'GET',
        headers: {
          'X-Worker-Secret':
            process.env.WORKER_SECRET || ''
        },
        signal: AbortSignal.timeout(15000)
      }
    );

    const data = await response.json();

    if (!response.ok || data.success !== true) {
      return res.status(502).json({
        success: false,
        worker: 'unhealthy',
        httpStatus: response.status
      });
    }

    return res.status(200).json({
      success: true,
      worker: 'connected',
      service: data.service,
      status: data.status
    });
  } catch (error) {
    console.error(
      'Render worker health check failed:',
      error.message
    );

    return res.status(502).json({
      success: false,
      worker: 'unreachable',
      message: 'Could not contact the render worker.'
    });
  }
});

module.exports = router;
