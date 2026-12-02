
const router = require('express').Router();

const {
  getDashboard,
  getUsers,
  getUser,
  updateUserStatus,
  getJobs,
  getJob,
  getProviders
} = require('../controllers/adminController');

const {
  protect,
  adminOnly
} = require('../middleware/auth');

// Every admin endpoint requires authentication and admin privileges.
router.use(protect);
router.use(adminOnly);

router.get('/dashboard', getDashboard);

router.get('/users', getUsers);
router.get('/users/:userId', getUser);
router.patch('/users/:userId/status', updateUserStatus);

router.get('/jobs', getJobs);
router.get('/jobs/:jobId', getJob);

router.get('/providers', getProviders);

module.exports = router;
