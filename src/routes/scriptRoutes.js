
'use strict';

const express = require('express');
const { generateScript } = require('../controllers/scriptController');
const { protect } = require('../middleware/auth');

const router = express.Router();

router.post('/generate', protect, generateScript);

module.exports = router;
