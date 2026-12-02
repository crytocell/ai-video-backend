
const MAX_CHARACTERS = 8;

function cleanText(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback;
}

function normalizeCharacter(character, index) {
  if (!character || typeof character !== 'object') {
    throw new Error(`Character ${index + 1} is invalid.`);
  }

  const name = cleanText(character.name);

  if (!name) {
    throw new Error(`Character ${index + 1} needs a name.`);
  }

  return {
    id: character.id || null,
    name,
    description: cleanText(character.description),
    appearance: cleanText(character.appearance),
    clothing: cleanText(
      character.clothing,
      'Keep the same clothing throughout the film unless the story specifies a change.'
    ),
    hairstyle: cleanText(character.hairstyle),
    facialFeatures: cleanText(character.facialFeatures),
    bodyDescription: cleanText(character.bodyDescription),
    voice: {
      language: cleanText(character.voice?.language, 'English'),
      accent: cleanText(character.voice?.accent, 'American'),
      voiceDescription: cleanText(character.voice?.voiceDescription)
    },
    identityRules: [
      'Maintain the same facial identity in every scene.',
      'Keep hairstyle and hair color consistent.',
      'Maintain the same apparent age and body proportions.',
      'Keep clothing consistent unless a scripted change occurs.',
      'Keep the character voice and accent consistent.'
    ]
  };
}

function createCharacterBible(characters = []) {
  if (!Array.isArray(characters)) {
    throw new Error('Characters must be provided as an array.');
  }

  if (characters.length > MAX_CHARACTERS) {
    throw new Error(`A film can contain up to ${MAX_CHARACTERS} main characters.`);
  }

  const normalized = characters.map(normalizeCharacter);

  const names = normalized.map(character =>
    character.name.toLowerCase()
  );

  if (new Set(names).size !== names.length) {
    throw new Error('Character names must be unique.');
  }

  return {
    totalCharacters: normalized.length,
    characters: normalized,
    continuityInstructions: [
      'Use the same character identity in every generated scene.',
      'Do not randomly change faces, hairstyles, skin appearance or body proportions.',
      'Keep clothing and accessories consistent.',
      'Do not change a character voice or accent between scenes.',
      'Only apply changes that are explicitly described in the screenplay.'
    ]
  };
}

function getCharacterByName(characterBible, name) {
  if (!characterBible || !Array.isArray(characterBible.characters)) {
    return null;
  }

  return characterBible.characters.find(
    character =>
      character.name.toLowerCase() === String(name).toLowerCase()
  ) || null;
}

function buildCharacterReferencePrompt(character) {
  if (!character) {
    throw new Error('Character information is required.');
  }

  return [
    `Character name: ${character.name}.`,
    `Description: ${character.description}.`,
    `Physical appearance: ${character.appearance}.`,
    `Hairstyle: ${character.hairstyle}.`,
    `Facial features: ${character.facialFeatures}.`,
    `Body description: ${character.bodyDescription}.`,
    `Clothing: ${character.clothing}.`,
    'Create a consistent visual identity for this fictional character.',
    'Preserve facial identity, hairstyle, proportions and clothing across scenes.'
  ].join(' ');
}

function buildSceneCharacterReferences(characterBible, scene) {
  const names = Array.isArray(scene.characters)
    ? scene.characters
    : [];

  return names.map(name => {
    const character = getCharacterByName(characterBible, name);

    if (!character) {
      return {
        name,
        found: false,
        referencePrompt: null
      };
    }

    return {
      name: character.name,
      found: true,
      characterId: character.id,
      voice: character.voice,
      referencePrompt: buildCharacterReferencePrompt(character)
    };
  });
}

function checkSceneCharacterConsistency(characterBible, scenes) {
  if (!Array.isArray(scenes)) {
    throw new Error('Scenes must be provided as an array.');
  }

  const issues = [];

  scenes.forEach((scene, index) => {
    const references = buildSceneCharacterReferences(
      characterBible,
      scene
    );

    references.forEach(reference => {
      if (!reference.found) {
        issues.push({
          sceneNumber: index + 1,
          character: reference.name,
          issue: 'Character is not present in the character bible.'
        });
      }
    });
  });

  return {
    consistent: issues.length === 0,
    issues
  };
}

module.exports = {
  createCharacterBible,
  getCharacterByName,
  buildCharacterReferencePrompt,
  buildSceneCharacterReferences,
  checkSceneCharacterConsistency
};
