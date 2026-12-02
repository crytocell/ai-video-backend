
'use strict';

const express = require('express');
const { protect } = require('../middleware/auth');

const {
  generateVideo,
  getVideoJob,
  getProjectVideoJobs,
  cancelVideoJob
} = require('../controllers/videoController');

const router = express.Router();

router.use(protect);

router.post('/generate', generateVideo);
router.get('/jobs/:jobId', getVideoJob);
router.get('/projects/:projectId/jobs', getProjectVideoJobs);
router.post('/jobs/:jobId/cancel', cancelVideoJob);

module.exports = router;
