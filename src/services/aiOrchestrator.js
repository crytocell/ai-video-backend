
const {
  validateScriptRequest,
  buildScriptPrompt,
  normalizeScript
} = require('./scriptEngine');

const SCRIPT_TIMEOUT_MS = 120000;

function createServiceError(message, statusCode = 503) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function extractText(result) {
  if (typeof result === 'string') {
    return result;
  }

  if (typeof result?.text === 'string') {
    return result.text;
  }

  if (typeof result?.content === 'string') {
    return result.content;
  }

  if (typeof result?.output === 'string') {
    return result.output;
  }

  throw createServiceError(
    'The text provider returned an unsupported response format.',
    502
  );
}

async function generateScreenplay(input, textProvider) {
  const request = validateScriptRequest(input);
  const prompt = buildScriptPrompt(request);

  if (!textProvider || typeof textProvider.generateText !== 'function') {
    throw createServiceError(
      'No text-generation provider is connected yet.'
    );
  }

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    SCRIPT_TIMEOUT_MS
  );

  try {
    const result = await textProvider.generateText({
      system: prompt.system,
      prompt: prompt.user,
      responseFormat: 'json',
      signal: controller.signal
    });

    const text = extractText(result);

    const screenplay = normalizeScript(text, request);

    return {
      success: true,
      stage: 'screenplay',
      provider: textProvider.name || 'configured-text-provider',
      screenplay,
      generatedAt: new Date().toISOString()
    };
  } catch (error) {
    if (error.name === 'AbortError') {
      throw createServiceError(
        'Screenplay generation timed out. Please try again.',
        504
      );
    }

    if (error.statusCode) {
      throw error;
    }

    throw createServiceError(
      'Unable to generate the screenplay right now.',
      502
    );
  } finally {
    clearTimeout(timeout);
  }
}

async function createProductionPlan(input, textProvider) {
  const result = await generateScreenplay(input, textProvider);

  const screenplay = result.screenplay;

  return {
    success: true,
    screenplay,
    productionPlan: {
      totalScenes: screenplay.scenes.length,
      targetDuration: screenplay.duration,
      actualSceneDuration: screenplay.actualSceneDuration,
      aspectRatio: screenplay.aspectRatio,
      scenes: screenplay.scenes.map(scene => ({
        sceneNumber: scene.sceneNumber,
        duration: scene.duration,
        characters: scene.characters,
        videoPrompt: scene.videoPrompt,
        dialogue: scene.dialogue,
        soundEffects: scene.soundEffects,
        music: scene.music
      }))
    },
    generatedAt: result.generatedAt
  };
}

module.exports = {
  generateScreenplay,
  createProductionPlan
};
