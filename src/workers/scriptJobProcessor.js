
'use strict';

const {
  generateScript
} = require('../services/scriptEngine');

const MAX_SCRIPT_DURATION = 30;
const MAX_SCENE_COUNT = 20;

async function processScriptJob({
  jobId,
  inputPayload = {},
  prompt
} = {}) {
  if (!jobId) {
    throw new Error('Job ID is required for script generation.');
  }

  const idea = String(
    inputPayload.idea ||
    inputPayload.prompt ||
    prompt ||
    ''
  ).trim();

  if (!idea) {
    throw new Error('A video idea is required for script generation.');
  }

  const targetDuration = Number(
    inputPayload.targetDuration || 30
  );

  const sceneCount = Number(
    inputPayload.sceneCount || 5
  );

  if (
    !Number.isFinite(targetDuration) ||
    targetDuration < 1 ||
    targetDuration > MAX_SCRIPT_DURATION
  ) {
    throw new Error('Script duration must be between 1 and 30 seconds.');
  }

  if (
    !Number.isInteger(sceneCount) ||
    sceneCount < 1 ||
    sceneCount > MAX_SCENE_COUNT
  ) {
    throw new Error('Scene count must be between 1 and 20.');
  }

  const result = await generateScript({
    idea,
    genre: inputPayload.genre || 'cinematic',
    targetDuration,
    sceneCount,
    characters: Array.isArray(inputPayload.characters)
      ? inputPayload.characters
      : [],
    additionalInstructions:
      inputPayload.additionalInstructions || ''
  });

  if (!result) {
    throw new Error('Script generation returned an empty result.');
  }

  return {
    success: true,
    jobId,
    script: result
  };
}

module.exports = {
  processScriptJob
};
