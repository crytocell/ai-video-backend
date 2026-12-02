
'use strict';

const express = require('express');
const { protect } = require('../middleware/auth');
const { uploadImage: uploadImageMiddleware } =
  require('../middleware/upload');

const {
  uploadImage
} = require('../controllers/mediaController');

const router = express.Router();

router.use(protect);

router.post(
  '/images',
  uploadImageMiddleware,
  uploadImage
);

router.post(
  '/characters/:characterId/reference-image',
  uploadImageMiddleware,
  uploadImage
);

module.exports = router;
