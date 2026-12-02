
const MAX_SCENE_DURATION = 8.5;
const MAX_TOTAL_DURATION = 30;

function cleanText(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback;
}

function createScenePrompt(scene, characters, globalStyle) {
  const sceneCharacters = (scene.characters || [])
    .map(name => {
      const character = characters.find(
        item => item.name.toLowerCase() === name.toLowerCase()
      );

      if (!character) return null;

      return [
        `Character: ${character.name}.`,
        `Appearance: ${character.appearance}.`,
        `Clothing: ${character.clothing}.`,
        `Identity consistency: ${character.identityRules}.`
      ].join(' ');
    })
    .filter(Boolean)
    .join('\n');

  return [
    `VISUAL STYLE: ${globalStyle}.`,
    `LOCATION: ${scene.location || 'As described in the scene'}.`,
    `ACTION: ${scene.action || scene.visualDescription}.`,
    `VISUAL DESCRIPTION: ${scene.visualDescription}.`,
    `CAMERA: ${scene.cameraDirection || 'Natural cinematic camera framing'}.`,
    `LIGHTING: ${scene.lighting || 'Natural cinematic lighting'}.`,
    `CHARACTER CONTINUITY:\n${sceneCharacters}`,
    'Maintain realistic human anatomy, consistent faces, clothing and proportions.',
    'Avoid sudden changes in character identity or scene geography.'
  ].join('\n');
}

function validateStoryboard(screenplay) {
  if (!screenplay || typeof screenplay !== 'object') {
    throw new Error('A valid screenplay is required.');
  }

  if (!Array.isArray(screenplay.scenes) || !screenplay.scenes.length) {
    throw new Error('The screenplay has no scenes.');
  }

  if (screenplay.scenes.length > 10) {
    throw new Error('A storyboard cannot contain more than 10 scenes.');
  }

  const totalDuration = screenplay.scenes.reduce(
    (total, scene) => total + Number(scene.duration || 0),
    0
  );

  if (totalDuration > MAX_TOTAL_DURATION) {
    throw new Error('The storyboard cannot exceed 30 seconds.');
  }

  for (const [index, scene] of screenplay.scenes.entries()) {
    const duration = Number(scene.duration);

    if (
      !Number.isFinite(duration) ||
      duration <= 0 ||
      duration > MAX_SCENE_DURATION
    ) {
      throw new Error(
        `Scene ${index + 1} must be between 0 and ${MAX_SCENE_DURATION} seconds.`
      );
    }
  }

  return true;
}

function createStoryboard(screenplay, options = {}) {
  validateStoryboard(screenplay);

  const globalStyle = cleanText(
    options.style,
    screenplay.visualStyle || 'Realistic cinematic film'
  );

  const characters = (screenplay.characters || []).map(character => ({
    name: cleanText(character.name),
    description: cleanText(character.description),
    appearance: cleanText(character.appearance),
    clothing: cleanText(character.clothing, 'Maintain clothing continuity'),
    identityRules: cleanText(
      character.identityRules,
      'Keep the same face, age appearance, hairstyle and body proportions.'
    ),
    voice: character.voice || {}
  }));

  const scenes = screenplay.scenes.map((scene, index) => {
    const normalizedScene = {
      sceneNumber: index + 1,
      duration: Number(scene.duration),
      location: cleanText(scene.location),
      visualDescription: cleanText(scene.visualDescription),
      action: cleanText(scene.action),
      cameraDirection: cleanText(scene.cameraDirection),
      lighting: cleanText(scene.lighting),
      characters: Array.isArray(scene.characters)
        ? scene.characters.map(name => cleanText(name)).filter(Boolean)
        : [],
      dialogue: Array.isArray(scene.dialogue)
        ? scene.dialogue
        : [],
      narration: cleanText(scene.narration),
      soundEffects: Array.isArray(scene.soundEffects)
        ? scene.soundEffects
        : [],
      music: cleanText(scene.music),
      videoPrompt: ''
    };

    normalizedScene.videoPrompt = createScenePrompt(
      normalizedScene,
      characters,
      globalStyle
    );

    return normalizedScene;
  });

  return {
    title: cleanText(screenplay.title, 'Untitled Film'),
    logline: cleanText(screenplay.logline),
    aspectRatio: screenplay.aspectRatio || '16:9',
    visualStyle: globalStyle,
    totalDuration: scenes.reduce(
      (total, scene) => total + scene.duration,
      0
    ),
    totalScenes: scenes.length,
    characters,
    scenes,
    createdAt: new Date().toISOString()
  };
}

function splitSceneForGeneration(scene, maxDuration = MAX_SCENE_DURATION) {
  if (!Number.isFinite(maxDuration) || maxDuration <= 0) {
    throw new Error('Maximum scene duration is invalid.');
  }

  const duration = Number(scene.duration);

  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('Scene duration is invalid.');
  }

  const clips = [];
  let remaining = duration;
  let clipNumber = 1;

  while (remaining > 0.001) {
    const clipDuration = Math.min(remaining, maxDuration);

    clips.push({
      sceneNumber: scene.sceneNumber,
      clipNumber,
      duration: Number(clipDuration.toFixed(2)),
      videoPrompt: scene.videoPrompt,
      location: scene.location,
      characters: scene.characters
    });

    remaining = Number((remaining - clipDuration).toFixed(2));
    clipNumber++;
  }

  return clips;
}

function createGenerationQueue(storyboard) {
  validateStoryboard(storyboard);

  return storyboard.scenes.flatMap(scene =>
    splitSceneForGeneration(scene).map(clip => ({
      ...clip,
      status: 'Queued',
      provider: null,
      jobId: null
    }))
  );
}

module.exports = {
  validateStoryboard,
  createStoryboard,
  splitSceneForGeneration,
  createGenerationQueue
};
