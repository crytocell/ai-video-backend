
'use strict';

const express = require('express');

const router = express.Router();

const {
  createVoiceProfile,
  getCharacterVoiceProfiles,
  generateVoice,
  generateDialogue
} = require('../controllers/voiceController');

const { protect } = require('../middleware/auth');

// All voice endpoints require authentication.
router.use(protect);

// Create a voice profile for a character.
router.post('/profiles', createVoiceProfile);

// Get available voice profiles for a character.
router.get(
  '/characters/:characterId/profiles',
  getCharacterVoiceProfiles
);

// Generate speech from text.
router.post('/generate', generateVoice);

// Generate dialogue with multiple speakers.
router.post('/dialogue', generateDialogue);

module.exports = router;
