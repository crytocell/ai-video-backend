
const router = require('express').Router();

const {
  createCharacter,
  getCharacters,
  getCharacter,
  updateCharacter,
  deleteCharacter
} = require('../controllers/characterController');

const { protect } = require('../middleware/auth');

router.use(protect);

// Create a character
router.post('/', createCharacter);

// Get all characters belonging to a project
router.get('/project/:projectId', getCharacters);

// Get, update, or delete one character
router.get('/:characterId', getCharacter);
router.put('/:characterId', updateCharacter);
router.delete('/:characterId', deleteCharacter);

module.exports = router;
