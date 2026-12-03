
'use strict';

const express = require('express');

const {
  protect
} = require('../middleware/auth');

const {
  createScript,
  getScript
} = require('../controllers/scriptController');

const router = express.Router();

// All screenplay routes require authentication.
router.use(protect);

// Create screenplay and save storyboard.
router.post('/', createScript);

// Retrieve a project's screenplay and storyboard.
router.get('/:projectId', getScript);

module.exports = router;
