
'use strict';

const express = require('express');

const router = express.Router();

const {
  createScene,
  getProjectScenes,
  getScene,
  updateScene,
  deleteScene
} = require('../controllers/sceneController');

const { protect } = require('../middleware/auth');

// All scene routes require authentication.
router.use(protect);

// Create a scene.
router.post('/', createScene);

// Get all scenes belonging to a project.
router.get('/project/:projectId', getProjectScenes);

// Get one scene.
router.get('/:sceneId', getScene);

// Update a scene.
router.put('/:sceneId', updateScene);

// Delete a scene.
router.delete('/:sceneId', deleteScene);

module.exports = router;
