
'use strict';

const piperProvider = require('../providers/voice/piper');

const MAX_TEXT_LENGTH = 3000;
const MAX_DIALOGUE_LINES = 100;

const ALLOWED_ACCENTS = ['American', 'British'];
const ALLOWED_LANGUAGES = ['English'];

// ============================================
// TEXT VALIDATION
// ============================================

function cleanText(value, field, maxLength = MAX_TEXT_LENGTH) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field} is required.`);
  }

  const result = value.trim();

  if (result.length > maxLength) {
    throw new Error(`${field} cannot exceed ${maxLength} characters.`);
  }

  return result;
}

// ============================================
// VOICE NORMALIZATION
// ============================================

function normalizeAccent(value) {
  const accent = String(value || 'American')
    .trim()
    .toLowerCase();

  const match = ALLOWED_ACCENTS.find(
    item => item.toLowerCase() === accent
  );

  if (!match) {
    throw new Error(
      'Unsupported voice accent. Choose American or British English.'
    );
  }

  return match;
}

function normalizeLanguage(value) {
  const language = String(value || 'English')
    .trim()
    .toLowerCase();

  if (language !== 'english' && language !== 'en') {
    throw new Error(
      'Only English voice generation is currently supported.'
    );
  }

  return 'English';
}

function normalizeVoiceSettings(settings = {}) {
  const speed = Number(settings.speed ?? 1);
  const pitch = Number(settings.pitch ?? 0);
  const volume = Number(settings.volume ?? 1);

  if (!Number.isFinite(speed) || speed < 0.5 || speed > 2) {
    throw new Error('Voice speed must be between 0.5 and 2.');
  }

  if (!Number.isFinite(pitch) || pitch < -12 || pitch > 12) {
    throw new Error('Voice pitch must be between -12 and 12.');
  }

  if (!Number.isFinite(volume) || volume < 0 || volume > 1) {
    throw new Error('Voice volume must be between 0 and 1.');
  }

  return {
    speed,
    pitch,
    volume
  };
}

// ============================================
// NORMALIZE REQUEST
// ============================================

function normalizeVoiceRequest(input = {}) {
  const text = cleanText(input.text, 'Speech text');

  return {
    text,

    language: normalizeLanguage(input.language),

    accent: normalizeAccent(input.accent),

    voiceModel: cleanText(
      input.voiceModel || 'default',
      'Voice model',
      150
    ),

    settings: normalizeVoiceSettings(input.settings),

    characterId: input.characterId || null,

    outputFormat: 'wav'
  };
}

// ============================================
// PROVIDER
// ============================================

function getVoiceProvider(providerName) {
  switch (String(providerName || 'piper').toLowerCase()) {
    case 'piper':
      return piperProvider;

    default:
      throw new Error(
        `Voice provider "${providerName}" is not supported.`
      );
  }
}

// ============================================
// GENERATE SPEECH
// ============================================

async function generateSpeech(input, options = {}) {
  const request = normalizeVoiceRequest(input);

  const provider = getVoiceProvider(
    options.provider || 'piper'
  );

  if (typeof provider.generateSpeech !== 'function') {
    throw new Error(
      'The selected voice provider is not configured correctly.'
    );
  }

  const result = await provider.generateSpeech(request);

  if (!result || !Buffer.isBuffer(result.buffer)) {
    throw new Error(
      'The voice provider did not return a valid audio Buffer.'
    );
  }

  const audioBuffer = result.buffer;

  return {
    success: true,

    provider: provider.name || 'piper',

    characterId: request.characterId,

    accent: request.accent,

    language: request.language,

    // Both properties reference the same audio Buffer.
    // buffer is used by voiceJobProcessor.js.
    // audio preserves compatibility with existing callers.
    buffer: audioBuffer,
    audio: audioBuffer,

    contentType: result.contentType || 'audio/wav',

    format: result.format || 'wav',

    duration: result.duration || null,

    voiceId: result.voiceId || request.voiceModel || null,

    generatedAt: new Date().toISOString()
  };
}

// ============================================
// GENERATE CHARACTER DIALOGUE
// ============================================

async function generateDialogue(
  dialogue,
  characterBible,
  options = {}
) {
  if (!Array.isArray(dialogue) || !dialogue.length) {
    throw new Error(
      'Dialogue must contain at least one line.'
    );
  }

  if (dialogue.length > MAX_DIALOGUE_LINES) {
    throw new Error(
      `Dialogue cannot contain more than ${MAX_DIALOGUE_LINES} lines.`
    );
  }

  if (
    !characterBible ||
    !Array.isArray(characterBible.characters)
  ) {
    throw new Error(
      'A valid character bible is required.'
    );
  }

  const results = [];

  for (const [index, line] of dialogue.entries()) {
    const characterName = cleanText(
      line.character,
      `Dialogue line ${index + 1} character`,
      100
    );

    const character = characterBible.characters.find(item =>
      String(item.name || '').toLowerCase() ===
      characterName.toLowerCase()
    );

    if (!character) {
      throw new Error(
        `Character "${characterName}" was not found.`
      );
    }

    const text = cleanText(
      line.text,
      `Dialogue line ${index + 1} text`
    );

    const voice = character.voice || {};

    const result = await generateSpeech({
      text,

      characterId: character.id,

      language: voice.language || 'English',

      accent: voice.accent || 'American',

      voiceModel:
        voice.voiceModel ||
        options.voiceModel ||
        'default',

      settings: voice.settings || {}
    }, options);

    results.push({
      lineNumber: index + 1,

      characterId: character.id || null,

      character: character.name,

      text,

      delivery: line.delivery || '',

      ...result
    });
  }

  return {
    success: true,
    totalLines: results.length,
    results
  };
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  normalizeVoiceRequest,
  normalizeVoiceSettings,
  generateSpeech,
  generateDialogue,
  getVoiceProvider
};
