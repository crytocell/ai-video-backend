
'use strict';

const express = require('express');

const router = express.Router();

const {
  createProject,
  getProjects,
  getProject,
  updateProject,
  deleteProject
} = require('../controllers/projectController');

const { protect } = require('../middleware/auth');

// All project routes require authentication.
router.use(protect);

// Create a project.
router.post('/', createProject);

// Get all projects belonging to the logged-in user.
router.get('/', getProjects);

// Get one project.
router.get('/:projectId', getProject);

// Update a project.
router.put('/:projectId', updateProject);

// Archive a project.
router.delete('/:projectId', deleteProject);

module.exports = router;
