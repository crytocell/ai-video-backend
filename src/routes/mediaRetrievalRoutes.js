
'use strict';

const express = require('express');
const { protect } = require('../middleware/auth');

const {
  getAssetFile
} = require('../controllers/mediaRetrievalController');

const router = express.Router();

router.use(protect);

router.get('/assets/:assetId/file', getAssetFile);

module.exports = router;
