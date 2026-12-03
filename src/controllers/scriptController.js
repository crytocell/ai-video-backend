
'use strict';

const {
  createVideoPlan,
  getVideoPlan
} = require('../services/aiOrchestrator');

// ============================================
// CREATE SCREENPLAY AND STORYBOARD
// ============================================

async function createScript(req, res, next) {
  try {
    const {
      projectId,
      idea,
      genre,
      targetDuration,
      sceneCount,
      characters,
      additionalInstructions
    } = req.body;

    if (!projectId || !idea) {
      return res.status(400).json({
        success: false,
        message: 'Project ID and story idea are required.'
      });
    }

    const result = await createVideoPlan({
      userId: req.user.id,
      projectId,
      idea,
      genre,
      targetDuration,
      sceneCount,
      characters,
      additionalInstructions
    });

    return res.status(201).json({
      success: true,
      message: 'Screenplay and storyboard created successfully.',
      data: result
    });

  } catch (error) {
    next(error);
  }
}

// ============================================
// GET PROJECT STORYBOARD
// ============================================

async function getScript(req, res, next) {
  try {
    const { projectId } = req.params;

    if (!projectId) {
      return res.status(400).json({
        success: false,
        message: 'Project ID is required.'
      });
    }

    const result = await getVideoPlan({
      userId: req.user.id,
      projectId
    });

    return res.status(200).json({
      success: true,
      data: result
    });

  } catch (error) {
    next(error);
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  createScript,
  getScript
};
