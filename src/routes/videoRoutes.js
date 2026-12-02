
const router = require('express').Router();

const { protect } = require('../middleware/auth');

const {
  generate,
  status,
  cancel
} = require('../controllers/videoController');

router.use(protect);

router.post('/generate', generate);
router.get('/jobs/:id', status);
router.delete('/jobs/:id', cancel);

module.exports = router;
