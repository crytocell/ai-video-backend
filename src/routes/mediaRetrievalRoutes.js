
'use strict';

const express = require('express');

const router = express.Router();

const {
  getAssetMedia,
  getMediaFile
} = require('../controllers/mediaRetrievalController');

const { protect } = require('../middleware/auth');

// All media retrieval routes require authentication.
router.use(protect);

// Retrieve a generated asset using its Airtable asset ID.
router.get('/assets/:assetId', getAssetMedia);

// Retrieve a registered media file using its storage key.
router.get('/file', getMediaFile);

module.exports = router;
