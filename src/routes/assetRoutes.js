
'use strict';

const express = require('express');

const router = express.Router();

const {
  getProjectAssets,
  getAsset,
  getProjectAssetsByType
} = require('../controllers/assetController');

const { protect } = require('../middleware/auth');

// All asset routes require authentication.
router.use(protect);

// Get all assets belonging to a project.
router.get('/project/:projectId', getProjectAssets);

// Get project assets filtered by type.
router.get(
  '/project/:projectId/type/:type',
  getProjectAssetsByType
);

// Get one asset.
router.get('/:assetId', getAsset);

module.exports = router;
