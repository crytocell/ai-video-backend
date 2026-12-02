
// src/routes/gpuRoutes.js

const router = require('express').Router();
const { getStatus } = require('../controllers/gpuController');

router.get('/status', getStatus);

module.exports = router;
