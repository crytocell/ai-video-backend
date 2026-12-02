
const router = require('express').Router();

const {
  createVoice,
  getCharacterVoices,
  getVoice,
  updateVoice,
  deleteVoice
} = require('../controllers/voiceController');

const { protect } = require('../middleware/auth');

router.use(protect);

router.post('/', createVoice);
router.get('/character/:characterId', getCharacterVoices);
router.get('/:voiceId', getVoice);
router.put('/:voiceId', updateVoice);
router.delete('/:voiceId', deleteVoice);

module.exports = router;
