
'use strict';

const express = require('express');
const { protect } = require('../middleware/auth');

const {
  getProjectAssets,
  getAsset,
  getProjectAssetsByType
} = require('../controllers/assetController');

const router = express.Router();

router.use(protect);

router.get('/project/:projectId', getProjectAssets);
router.get('/project/:projectId/type/:type', getProjectAssetsByType);
router.get('/:assetId', getAsset);

module.exports = router;
