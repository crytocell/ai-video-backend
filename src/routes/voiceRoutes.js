
'use strict';

const express = require('express');
const { protect } = require('../middleware/auth');

const {
  createVoiceProfile,
  getCharacterVoices,
  generateVoice,
  generateDialogue
} = require('../controllers/voiceController');

const router = express.Router();

router.use(protect);

router.post('/profiles', createVoiceProfile);
router.get('/characters/:characterId/profiles', getCharacterVoices);

router.post('/generate', generateVoice);
router.post('/dialogue', generateDialogue);

module.exports = router;
