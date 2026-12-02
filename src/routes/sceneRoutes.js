
'use strict';

const express = require('express');
const { protect } = require('../middleware/auth');

const {
  createScene,
  getProjectScenes,
  updateScene,
  deleteScene
} = require('../controllers/sceneController');

const router = express.Router();

router.use(protect);

router.post('/', createScene);
router.get('/project/:projectId', getProjectScenes);
router.put('/project/:projectId/:sceneId', updateScene);
router.delete('/project/:projectId/:sceneId', deleteScene);

module.exports = router;
