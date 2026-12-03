
'use strict';

const express = require('express');

const router = express.Router();

const {
  createCharacter,
  getProjectCharacters,
  getCharacter,
  updateCharacter,
  deleteCharacter
} = require('../controllers/characterController');

const { protect } = require('../middleware/auth');

// All character routes require authentication.
router.use(protect);

// Create a character.
router.post('/', createCharacter);

// List characters belonging to a project.
router.get('/project/:projectId', getProjectCharacters);

// Get one character.
router.get('/:characterId', getCharacter);

// Update a character.
router.put('/:characterId', updateCharacter);

// Delete a character.
router.delete('/:characterId', deleteCharacter);

module.exports = router;
