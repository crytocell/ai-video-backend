
'use strict';

const { generateText } = require('../providers/text/textWorker');

const MAX_TOTAL_DURATION = 30;
const MAX_SCENE_DURATION = 8.5;
const MAX_SCENES = 10;
const MAX_IDEA_LENGTH = 5000;

const SYSTEM_PROMPT = `
You are a professional film screenwriter and AI video production director.

Create cinematic, visually detailed scripts for short AI-generated videos.

Rules:
1. Write in English.
2. Make every scene visually understandable.
3. Describe character actions, expressions, camera movement and environment.
4. Keep character appearances consistent across scenes.
5. Include dialogue only when appropriate.
6. Give every scene a duration between 1 and 8.5 seconds.
7. Keep the total video duration at or below 30 seconds.
8. Return valid JSON only.
9. Do not include Markdown code fences.
10. Follow the exact requested scene count.
11. The combined scene durations must not exceed the requested target duration.
12. Distribute the requested duration across all scenes as evenly as practical.

Return this structure:
{
  "title": "Video title",
  "description": "Short summary",
  "genre": "Genre",
  "totalDuration": 20,
  "scenes": [
    {
      "sceneNumber": 1,
      "name": "Opening",
      "description": "What happens visually",
      "prompt": "Detailed cinematic generation prompt",
      "duration": 5,
      "dialogue": []
    }
  ]
}
`;

// ============================================
// VALIDATION
// ============================================

function validateIdea(idea) {
  if (
    typeof idea !== 'string' ||
    !idea.trim()
  ) {
    throw new Error(
      'A story idea is required.'
    );
  }

  if (idea.length > MAX_IDEA_LENGTH) {
    throw new Error(
      'Story idea is too long.'
    );
  }

  return idea.trim();
}

function normalizeDuration(value) {
  const duration = Number(value);

  if (
    !Number.isFinite(duration) ||
    duration < 1 ||
    duration > MAX_SCENE_DURATION
  ) {
    throw new Error(
      `Each scene must last between 1 and ${MAX_SCENE_DURATION} seconds.`
    );
  }

  return Math.round(duration * 100) / 100;
}

function normalizeScene(scene, index) {
  if (!scene || typeof scene !== 'object') {
    throw new Error(
      `Scene ${index + 1} is invalid.`
    );
  }

  const description = String(
    scene.description || ''
  ).trim();

  const prompt = String(
    scene.prompt || ''
  ).trim();

  if (!description || !prompt) {
    throw new Error(
      `Scene ${index + 1} requires a description and prompt.`
    );
  }

  if (
    description.length > 2000 ||
    prompt.length > 5000
  ) {
    throw new Error(
      `Scene ${index + 1} contains too much text.`
    );
  }

  const dialogue = Array.isArray(scene.dialogue)
    ? scene.dialogue.map(line => {
        if (!line || typeof line !== 'object') {
          throw new Error('Invalid dialogue line.');
        }

        const character = String(
          line.character || ''
        ).trim();

        const text = String(
          line.text || ''
        ).trim();

        if (
          !character ||
          !text ||
          character.length > 100 ||
          text.length > 1000
        ) {
          throw new Error(
            'Dialogue requires a character name and valid text.'
          );
        }

        return {
          character,
          text
        };
      })
    : [];

  return {
    sceneNumber: index + 1,
    name: String(
      scene.name || `Scene ${index + 1}`
    ).trim().slice(0, 150),
    description,
    prompt,
    duration: normalizeDuration(scene.duration),
    dialogue
  };
}

function validateScript(script) {
  if (!script || typeof script !== 'object') {
    throw new Error(
      'Generated screenplay is invalid.'
    );
  }

  if (
    !Array.isArray(script.scenes) ||
    script.scenes.length === 0 ||
    script.scenes.length > MAX_SCENES
  ) {
    throw new Error(
      `A screenplay must contain between 1 and ${MAX_SCENES} scenes.`
    );
  }

  const scenes = script.scenes.map(
    normalizeScene
  );

  const totalDuration = scenes.reduce(
    (total, scene) => total + scene.duration,
    0
  );

  if (totalDuration > MAX_TOTAL_DURATION) {
    throw new Error(
      `Total screenplay duration cannot exceed ${MAX_TOTAL_DURATION} seconds.`
    );
  }

  return {
    title: String(
      script.title || 'Untitled Video'
    ).trim().slice(0, 150),
    description: String(
      script.description || ''
    ).trim().slice(0, 2000),
    genre: String(
      script.genre || 'Cinematic'
    ).trim().slice(0, 100),
    totalDuration: Math.round(totalDuration * 100) / 100,
    scenes
  };
}

// ============================================
// JSON EXTRACTION
// ============================================

function parseGeneratedScript(text) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error(
      'The screenplay generator returned no content.'
    );
  }

  let source = text.trim();

  source = source
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');

  try {
    return JSON.parse(source);
  } catch {
    throw new Error(
      'The generated screenplay is not valid JSON. Please try again.'
    );
  }
}

// ============================================
// GENERATE SCREENPLAY
// ============================================

async function generateScript({
  idea,
  genre = 'Cinematic',
  targetDuration = 20,
  sceneCount = 4,
  characters = [],
  additionalInstructions = '',
  signal
} = {}) {
  const cleanIdea = validateIdea(idea);

  const duration = Number(targetDuration);
  const count = Number(sceneCount);

  if (
    !Number.isFinite(duration) ||
    duration < 1 ||
    duration > MAX_TOTAL_DURATION
  ) {
    throw new Error(
      `Target duration must be between 1 and ${MAX_TOTAL_DURATION} seconds.`
    );
  }

  if (
    !Number.isInteger(count) ||
    count < 1 ||
    count > MAX_SCENES
  ) {
    throw new Error(
      `Scene count must be between 1 and ${MAX_SCENES}.`
    );
  }

  if (
    duration < count
  ) {
    throw new Error(
      'Target duration must allow at least 1 second for every requested scene.'
    );
  }

  if (
    !Array.isArray(characters) ||
    characters.length > 8
  ) {
    throw new Error(
      'A maximum of eight characters is supported.'
    );
  }

  const characterDescriptions = characters.map(
    character => {
      if (
        !character ||
        typeof character !== 'object'
      ) {
        throw new Error('Invalid character profile.');
      }

      return {
        name: String(character.name || '').trim(),
        appearance: String(
          character.appearance || ''
        ).trim(),
        gender: String(
          character.gender || ''
        ).trim()
      };
    }
  );

  const prompt = `
STORY IDEA:
${cleanIdea}

GENRE:
${String(genre).slice(0, 100)}

TARGET TOTAL DURATION:
${duration} seconds maximum.

REQUESTED SCENE COUNT:
${count}

CHARACTER PROFILES:
${JSON.stringify(characterDescriptions)}

ADDITIONAL INSTRUCTIONS:
${String(additionalInstructions).slice(0, 2000)}

Create exactly ${count} scenes.

Duration requirements:
- Each scene must last at least 1 second.
- Each scene must not exceed ${MAX_SCENE_DURATION} seconds.
- The combined duration must not exceed ${duration} seconds.
- Distribute the available duration across the scenes.
- Do not add extra scenes.
- Make sure the sum of all scene durations matches the totalDuration field.

Return the required JSON screenplay structure.
`;

  const result = await generateText({
    system: SYSTEM_PROMPT,
    prompt,
    responseFormat: 'json',
    signal
  });

  const parsed = parseGeneratedScript(
    result.text
  );

  const screenplay = validateScript(parsed);

  if (screenplay.totalDuration > duration) {
    throw new Error(
      'Generated screenplay exceeds the requested duration.'
    );
  }

  if (screenplay.scenes.length !== count) {
    throw new Error(
      'Generated screenplay did not contain the requested number of scenes. Please try again.'
    );
  }

  return screenplay;
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  generateScript,
  validateScript,
  validateIdea,
  parseGeneratedScript
};
