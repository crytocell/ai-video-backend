
const videoService = require('../services/videoGeneration');

exports.generate = async (req, res) => {
  try {
    const {
      prompt,
      duration = 5,
      aspectRatio = '1280:720',
      projectId = ''
    } = req.body;

    const result = await videoService.createVideo({
      userId: req.user.id,
      projectId,
      prompt,
      duration,
      aspectRatio
    });

    return res.status(202).json({
      success: true,
      message: 'Video generation submitted',
      job: result
    });

  } catch (error) {
    console.error('Video generation error:', error.message);

    return res.status(error.status || 400).json({
      success: false,
      message: error.message
    });
  }
};

exports.status = async (req, res) => {
  try {
    const result = await videoService.checkVideo({
      jobId: req.params.id,
      userId: req.user.id
    });

    return res.json({
      success: true,
      job: result
    });

  } catch (error) {
    console.error('Video status error:', error.message);

    return res.status(error.status || 500).json({
      success: false,
      message: error.message
    });
  }
};

exports.cancel = async (req, res) => {
  try {
    const result = await videoService.cancelVideo({
      jobId: req.params.id,
      userId: req.user.id
    });

    return res.json({
      success: true,
      job: result
    });

  } catch (error) {
    console.error('Video cancellation error:', error.message);

    return res.status(error.status || 500).json({
      success: false,
      message: error.message
    });
  }
};
