
'use strict';

const {
  generateSpeech
} = require('../services/voiceGeneration');

const mediaService = require('../services/mediaService');
const assetService = require('../services/assetService');

const MAX_TEXT_LENGTH = 3000;
const MAX_DIALOGUE_LINES = 100;

const ALLOWED_ACCENTS = [
  'American',
  'British'
];

const ALLOWED_GENDERS = [
  'male',
  'female'
];

const ALLOWED_LANGUAGES = [
  'English'
];

// ============================================
// HELPERS
// ============================================

function normalizeAccent(value) {
  const match = ALLOWED_ACCENTS.find(
    item =>
      item.toLowerCase() ===
      String(value || 'American').toLowerCase()
  );

  if (!match) {
    throw new Error(
      'Only American and British accents are supported.'
    );
  }

  return match;
}

function normalizeGender(value) {
  const gender = String(value || 'female').toLowerCase();

  if (!ALLOWED_GENDERS.includes(gender)) {
    throw new Error('Unsupported voice gender.');
  }

  return gender;
}

function normalizeLanguage(value) {
  const match = ALLOWED_LANGUAGES.find(
    item =>
      item.toLowerCase() ===
      String(value || 'English').toLowerCase()
  );

  if (!match) {
    throw new Error('Only English voice generation is supported.');
  }

  return match;
}

function normalizeDialogue(inputPayload) {
  if (!inputPayload || typeof inputPayload !== 'object') {
    throw new Error('Voice job input is required.');
  }

  let dialogue;

  if (Array.isArray(inputPayload.dialogue)) {
    dialogue = inputPayload.dialogue;
  } else if (typeof inputPayload.text === 'string') {
    dialogue = [{
      text: inputPayload.text,
      characterId: inputPayload.characterId,
      voice: inputPayload.voice || {}
    }];
  } else {
    throw new Error('Voice job must contain dialogue or text.');
  }

  if (!dialogue.length) {
    throw new Error('At least one dialogue line is required.');
  }

  if (dialogue.length > MAX_DIALOGUE_LINES) {
    throw new Error(
      `Dialogue cannot contain more than ${MAX_DIALOGUE_LINES} lines.`
    );
  }

  return dialogue.map((line, index) => {
    if (!line || typeof line !== 'object') {
      throw new Error(`Dialogue line ${index + 1} is invalid.`);
    }

    if (
      typeof line.text !== 'string' ||
      !line.text.trim() ||
      line.text.length > MAX_TEXT_LENGTH
    ) {
      throw new Error(
        `Dialogue line ${index + 1} must contain valid text.`
      );
    }

    const voice = line.voice || {};

    const gender = normalizeGender(
      voice.gender || line.gender
    );

    const accent = normalizeAccent(
      voice.accent || line.accent
    );

    const language = normalizeLanguage(
      voice.language || line.language
    );

    const settings = voice.settings || {
      speed: voice.speed ?? line.speed ?? 1,
      pitch: voice.pitch ?? line.pitch ?? 0,
      volume: voice.volume ?? line.volume ?? 1
    };

    return {
      text: line.text.trim(),

      characterId:
        line.characterId ||
        voice.characterId ||
        inputPayload.characterId ||
        null,

      voiceModel:
        voice.voiceModel ||
        voice.voiceId ||
        line.voiceModel ||
        inputPayload.voiceModel ||
        'default',

      gender,
      accent,
      language,
      settings
    };
  });
}

function getAudioExtension(contentType) {
  const type = String(contentType || '').toLowerCase();

  if (type.includes('wav')) {
    return 'wav';
  }

  throw new Error(
    'Unsupported generated audio format. WAV is required.'
  );
}

// ============================================
// PROCESS VOICE JOB
// ============================================

async function processVoiceJob({
  userId,
  jobId,
  projectId,
  sceneId,
  inputPayload
}) {
  if (!userId || !jobId) {
    throw new Error(
      'Voice job requires a user ID and job ID.'
    );
  }

  const dialogue = normalizeDialogue(inputPayload);

  const audioAssets = [];

  for (let index = 0; index < dialogue.length; index += 1) {
    const line = dialogue[index];

    const result = await generateSpeech({
      text: line.text,
      language: line.language,
      accent: line.accent,
      voiceModel: line.voiceModel,
      characterId: line.characterId,
      settings: line.settings
    });

    if (
      !result ||
      result.success !== true ||
      !Buffer.isBuffer(result.buffer) ||
      result.buffer.length === 0
    ) {
      throw new Error(
        `Audio generation failed for dialogue line ${index + 1}.`
      );
    }

    const extension = getAudioExtension(
      result.contentType
    );

    const fileName = [
      'voice',
      jobId,
      String(index + 1),
      `${Date.now()}.${extension}`
    ].join('-');

    const saved = await mediaService.saveAudio({
      userId,
      fileName,
      contentType: result.contentType,
      buffer: result.buffer
    });

    if (!saved || !saved.key) {
      throw new Error(
        `Audio storage failed for dialogue line ${index + 1}.`
      );
    }

    const asset = await assetService.createGeneratedAsset({
      userId,
      projectId: projectId || null,
      sceneId: sceneId || null,
      jobId,
      type: 'audio',
      name: fileName,
      storageKey: saved.key,
      contentType: result.contentType,
      size: saved.size,
      metadata: {
        lineNumber: index + 1,
        characterId: line.characterId,
        accent: result.accent,
        language: result.language,
        duration: result.duration,
        voiceId: result.voiceId
      }
    });

    audioAssets.push({
      lineNumber: index + 1,
      characterId: line.characterId,
      storageKey: saved.key,
      contentType: result.contentType,
      duration: result.duration,
      asset
    });
  }

  return {
    success: true,
    jobId,
    projectId: projectId || null,
    sceneId: sceneId || null,
    totalLines: audioAssets.length,
    audioAssets
  };
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  processVoiceJob,
  normalizeDialogue,
  getAudioExtension
};
