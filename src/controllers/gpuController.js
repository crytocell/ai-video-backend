
// src/controllers/gpuController.js

const {
  getGpuStatus
} = require('../services/gpuManager');

exports.getStatus = async (req, res) => {
  try {
    const result = await getGpuStatus();

    return res.status(200).json({
      success: true,
      message: 'GPU provider status retrieved',
      data: result
    });
  } catch (error) {
    console.error('GPU status error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to retrieve GPU provider status'
    });
  }
};
