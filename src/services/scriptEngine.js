
const MAX_PROMPT_LENGTH = 5000;
const MAX_SCRIPT_LENGTH = 30000;
const MAX_SCENES = 10;
const MAX_SCENE_DURATION = 8.5;

const ALLOWED_ASPECT_RATIOS = ['16:9', '9:16', '1:1'];

const ALLOWED_ACCENTS = [
  'American',
  'British',
  'Nigerian',
  'Neutral'
];

function cleanText(value, maxLength, fieldName, required = false) {
  if (value === undefined || value === null) {
    if (required) {
      throw new Error(`${fieldName} is required.`);
    }

    return '';
  }

  if (typeof value !== 'string') {
    throw new Error(`${fieldName} must be text.`);
  }

  const cleaned = value.trim();

  if (required && !cleaned) {
    throw new Error(`${fieldName} is required.`);
  }

  if (cleaned.length > maxLength) {
    throw new Error(`${fieldName} cannot exceed ${maxLength} characters.`);
  }

  return cleaned;
}

function validateScriptRequest(input = {}) {
  const prompt = cleanText(
    input.prompt,
    MAX_PROMPT_LENGTH,
    'Video idea',
    true
  );

  const genre = cleanText(input.genre, 80, 'Genre') || 'Drama';
  const tone = cleanText(input.tone, 80, 'Tone') || 'Cinematic';
  const language = cleanText(input.language, 60, 'Language') || 'English';
  const style = cleanText(input.style, 150, 'Visual style') || 'Realistic cinematic';

  const duration = Number(input.duration || 30);

  if (!Number.isFinite(duration) || duration < 3 || duration > 30) {
    throw new Error('Video duration must be between 3 and 30 seconds.');
  }

  const aspectRatio = input.aspectRatio || '16:9';

  if (!ALLOWED_ASPECT_RATIOS.includes(aspectRatio)) {
    throw new Error('Aspect ratio must be 16:9, 9:16, or 1:1.');
  }

  const accent = input.accent || 'American';

  if (!ALLOWED_ACCENTS.includes(accent)) {
    throw new Error('Accent must be American, British, Nigerian, or Neutral.');
  }

  const characters = Array.isArray(input.characters)
    ? input.characters.slice(0, 8).map((character, index) => {
        if (!character || typeof character !== 'object') {
          throw new Error(`Character ${index + 1} is invalid.`);
        }

        return {
          id: character.id || null,
          name: cleanText(
            character.name,
            100,
            `Character ${index + 1} name`,
            true
          ),
          description: cleanText(
            character.description,
            1000,
            `Character ${index + 1} description`
          ),
          appearance: cleanText(
            character.appearance,
            1500,
            `Character ${index + 1} appearance`
          ),
          accent: ALLOWED_ACCENTS.includes(character.accent)
            ? character.accent
            : accent
        };
      })
    : [];

  return {
    prompt,
    genre,
    tone,
    language,
    style,
    duration,
    aspectRatio,
    accent,
    characters,
    includeDialogue: input.includeDialogue !== false,
    includeNarration: input.includeNarration === true
  };
}

function buildScriptPrompt(input) {
  const request = validateScriptRequest(input);

  const sceneCount = Math.min(
    MAX_SCENES,
    Math.max(1, Math.ceil(request.duration / MAX_SCENE_DURATION))
  );

  const characterInstructions = request.characters.length
    ? request.characters.map(character => (
        `- ${character.name}: ${character.description}. ` +
        `Appearance: ${character.appearance || 'Design consistently from description'}. ` +
        `Accent: ${character.accent}.`
      )).join('\n')
    : 'Create suitable original characters only when the story requires them.';

  return {
    system: [
      'You are a professional screenplay writer and film director.',
      'Create an original, visually coherent short-film screenplay.',
      'Keep character identities, clothing, facial features, and voices consistent.',
      'Use clear physical actions that a video-generation model can visualize.',
      'Write natural dialogue that matches each character.',
      'Avoid impossible camera movements and contradictory actions.',
      'Do not add extra scenes beyond the requested scene count.',
      'Return valid JSON only, without Markdown fences.'
    ].join(' '),

    user: `
VIDEO IDEA:
${request.prompt}

CREATIVE DIRECTION:
Genre: ${request.genre}
Tone: ${request.tone}
Visual style: ${request.style}
Language: ${request.language}
Target duration: ${request.duration} seconds
Aspect ratio: ${request.aspectRatio}
Default dialogue accent: ${request.accent}

CHARACTERS:
${characterInstructions}

REQUIREMENTS:
- Create exactly ${sceneCount} scenes.
- Keep the total duration close to ${request.duration} seconds.
- Each scene must be between 1 and ${MAX_SCENE_DURATION} seconds.
- Give each scene a visual description, camera direction, lighting, and action.
- Preserve character appearance and identity across every scene.
- Use dialogue only when it helps the story.
- ${request.includeDialogue ? 'Include natural spoken dialogue where appropriate.' : 'Do not include spoken dialogue.'}
- ${request.includeNarration ? 'Include narration where appropriate.' : 'Do not add narration.'}
- Include audio and environmental sound suggestions.
- Avoid placing subtitles or written text inside the generated video unless the story requires it.

RETURN THIS JSON STRUCTURE:
{
  "title": "Short film title",
  "logline": "One sentence summary",
  "genre": "${request.genre}",
  "tone": "${request.tone}",
  "duration": ${request.duration},
  "aspectRatio": "${request.aspectRatio}",
  "characters": [
    {
      "name": "Character name",
      "description": "Character personality and role",
      "appearance": "Detailed consistent physical appearance",
      "voice": {
        "language": "${request.language}",
        "accent": "${request.accent}",
        "voiceDescription": "Voice characteristics"
      }
    }
  ],
  "scenes": [
    {
      "sceneNumber": 1,
      "duration": 8,
      "location": "Location",
      "visualDescription": "What the viewer sees",
      "action": "What happens",
      "cameraDirection": "Camera framing and movement",
      "lighting": "Lighting description",
      "characters": ["Character name"],
      "dialogue": [
        {
          "character": "Character name",
          "text": "Spoken words",
          "delivery": "Emotional delivery"
        }
      ],
      "narration": "",
      "soundEffects": ["Sound suggestion"],
      "music": "Music suggestion",
      "videoPrompt": "Detailed standalone video-generation prompt"
    }
  ]
}

Return JSON only.
`.trim(),

    request,
    expectedSceneCount: sceneCount
  };
}

function normalizeScript(rawScript, request) {
  let parsed = rawScript;

  if (typeof rawScript === 'string') {
    let cleaned = rawScript.trim();

    cleaned = cleaned
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '');

    try {
      parsed = JSON.parse(cleaned);
    } catch {
      throw new Error('The script provider returned invalid JSON.');
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('The generated screenplay has an invalid structure.');
  }

  if (!Array.isArray(parsed.scenes) || !parsed.scenes.length) {
    throw new Error('The generated screenplay contains no scenes.');
  }

  if (parsed.scenes.length > MAX_SCENES) {
    throw new Error(`The screenplay cannot contain more than ${MAX_SCENES} scenes.`);
  }

  const characters = Array.isArray(parsed.characters)
    ? parsed.characters
    : [];

  const scenes = parsed.scenes.map((scene, index) => {
    if (!scene || typeof scene !== 'object') {
      throw new Error(`Scene ${index + 1} is invalid.`);
    }

    const duration = Number(scene.duration);

    if (
      !Number.isFinite(duration) ||
      duration <= 0 ||
      duration > MAX_SCENE_DURATION
    ) {
      throw new Error(
        `Scene ${index + 1} must have a duration between 1 and ${MAX_SCENE_DURATION} seconds.`
      );
    }

    const dialogue = Array.isArray(scene.dialogue)
      ? scene.dialogue.map(line => ({
          character: cleanText(line.character, 100, 'Dialogue character', true),
          text: cleanText(line.text, 1000, 'Dialogue text', true),
          delivery: cleanText(line.delivery, 200, 'Dialogue delivery')
        }))
      : [];

    return {
      sceneNumber: index + 1,
      duration,
      location: cleanText(scene.location, 200, 'Scene location'),
      visualDescription: cleanText(
        scene.visualDescription,
        3000,
        'Scene visual description',
        true
      ),
      action: cleanText(scene.action, 2000, 'Scene action'),
      cameraDirection: cleanText(
        scene.cameraDirection,
        1000,
        'Camera direction'
      ),
      lighting: cleanText(scene.lighting, 500, 'Lighting'),
      characters: Array.isArray(scene.characters)
        ? scene.characters.slice(0, 8).map(name =>
            cleanText(name, 100, 'Scene character')
          )
        : [],
      dialogue,
      narration: cleanText(scene.narration, 1000, 'Narration'),
      soundEffects: Array.isArray(scene.soundEffects)
        ? scene.soundEffects.slice(0, 10).map(sound =>
            cleanText(sound, 200, 'Sound effect')
          )
        : [],
      music: cleanText(scene.music, 300, 'Music'),
      videoPrompt: cleanText(
        scene.videoPrompt || scene.visualDescription,
        4000,
        'Video prompt',
        true
      )
    };
  });

  const totalDuration = scenes.reduce(
    (total, scene) => total + scene.duration,
    0
  );

  if (totalDuration > request.duration + 1) {
    throw new Error('Generated scenes exceed the requested video duration.');
  }

  return {
    title: cleanText(parsed.title, 150, 'Screenplay title') || 'Untitled Film',
    logline: cleanText(parsed.logline, 500, 'Logline'),
    genre: request.genre,
    tone: request.tone,
    duration: request.duration,
    actualSceneDuration: totalDuration,
    aspectRatio: request.aspectRatio,
    characters: characters.slice(0, 8),
    scenes
  };
}

module.exports = {
  validateScriptRequest,
  buildScriptPrompt,
  normalizeScript,
  MAX_SCENES,
  MAX_SCENE_DURATION,
  MAX_SCRIPT_LENGTH
};
