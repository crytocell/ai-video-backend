
'use strict';

const { generateScreenplay } = require('../services/aiOrchestrator');
const { createStoryboard } = require('../services/storyboardEngine');
const textWorker = require('../providers/text/textWorker');

async function generateScript(req, res, next) {
  try {
    const input = req.body || {};

    const screenplay = await generateScreenplay(
      input,
      textWorker
    );

    const storyboard = createStoryboard(screenplay, {
      style: input.style,
      aspectRatio: input.aspectRatio,
      duration: input.duration
    });

    return res.status(200).json({
      success: true,
      message: 'Screenplay generated successfully.',
      data: {
        screenplay,
        storyboard
      }
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  generateScript
};
