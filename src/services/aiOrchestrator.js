
'use strict';

const {
  generateScript
} = require('./scriptEngine');

const {
  createStoryboard,
  getStoryboard
} = require('./storyboardEngine');

// ============================================
// CONFIGURATION
// ============================================

const MAX_PROJECT_ID_LENGTH = 100;

// ============================================
// VALIDATION
// ============================================

function validateIdentifiers({ userId, projectId }) {
  if (
    typeof userId !== 'string' ||
    !userId.trim()
  ) {
    throw new Error('A valid user ID is required.');
  }

  if (
    typeof projectId !== 'string' ||
    !projectId.trim() ||
    projectId.length > MAX_PROJECT_ID_LENGTH
  ) {
    throw new Error('A valid project ID is required.');
  }
}

// ============================================
// CREATE VIDEO PLAN
// ============================================

async function createVideoPlan({
  userId,
  projectId,
  idea,
  genre = 'Cinematic',
  targetDuration = 20,
  sceneCount = 4,
  characters = [],
  additionalInstructions = '',
  signal
} = {}) {
  validateIdentifiers({ userId, projectId });

  // Step 1: Generate screenplay.
  const screenplay = await generateScript({
    idea,
    genre,
    targetDuration,
    sceneCount,
    characters,
    additionalInstructions,
    signal
  });

  // Step 2: Convert screenplay scenes into
  // the format accepted by storyboardEngine.
  const scenes = screenplay.scenes.map(scene => ({
    name: scene.name,
    description: scene.description,
    prompt: scene.prompt,
    duration: scene.duration
  }));

  // Step 3: Save the storyboard.
  const storyboard = await createStoryboard({
    userId,
    projectId,
    scenes
  });

  return {
    success: true,
    projectId,
    screenplay: {
      title: screenplay.title,
      description: screenplay.description,
      genre: screenplay.genre,
      totalDuration: screenplay.totalDuration,
      sceneCount: screenplay.scenes.length,
      scenes: screenplay.scenes
    },
    storyboard
  };
}

// ============================================
// GET EXISTING VIDEO PLAN
// ============================================

async function getVideoPlan({
  userId,
  projectId
} = {}) {
  validateIdentifiers({ userId, projectId });

  const storyboard = await getStoryboard({
    userId,
    projectId
  });

  return {
    success: true,
    projectId,
    storyboard
  };
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  createVideoPlan,
  getVideoPlan
};
