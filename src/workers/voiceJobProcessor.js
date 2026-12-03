
'use strict';

const {
  generateSpeech
} = require('../services/voiceGeneration');

const mediaService = require('../services/mediaService');
const assetService = require('../services/assetService');

const MAX_TEXT_LENGTH = 3000;
const MAX_DIALOGUE_LINES = 100;
const MAX_TOTAL_TEXT_LENGTH = 30000;

const ALLOWED_ACCENTS = [
  'American',
  'British'
];

const ALLOWED_GENDERS = [
  'male',
  'female',
  'neutral'
];

const ALLOWED_LANGUAGES = [
  'English'
];

// ============================================
// HELPERS
// ============================================

function cleanString(value, fallback = '') {
  return typeof value === 'string'
    ? value.trim()
    : fallback;
}

function normalizeGender(value) {
  const gender = cleanString(value, 'female').toLowerCase();

  if (!ALLOWED_GENDERS.includes(gender)) {
    throw new Error(`Unsupported voice gender: ${value}.`);
  }

  return gender;
}

function normalizeVoiceSettings(settings = {}) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return {};
  }

  return {
    ...(settings.speed !== undefined
      ? { speed: settings.speed }
      : {}),
    ...(settings.pitch !== undefined
      ? { pitch: settings.pitch }
      : {}),
    ...(settings.volume !== undefined
      ? { volume: settings.volume }
      : {})
  };
}

// ============================================
// NORMALIZE DIALOGUE
// ============================================

function normalizeDialogue(inputPayload = {}) {
  if (
    !inputPayload ||
    typeof inputPayload !== 'object' ||
    Array.isArray(inputPayload)
  ) {
    throw new Error('Invalid voice generation payload.');
  }

  let dialogue = [];

  // Current controller dialogue format.
  if (Array.isArray(inputPayload.lines)) {
    dialogue = inputPayload.lines.map(line => {
      const profile = line?.voiceProfile || {};

      return {
        text: line?.text,
        voice: profile.voiceId || profile.voiceModel || null,
        voiceModel: profile.voiceModel || profile.voiceId || null,
        gender: profile.gender,
        accent: profile.accent,
        language: profile.language,
        settings: profile.settings,
        emotion: line?.emotion || profile.emotion
      };
    });
  }

  // Legacy dialogue format.
  else if (Array.isArray(inputPayload.dialogue)) {
    dialogue = inputPayload.dialogue;
  }

  // Current controller single-speech format.
  else if (
    typeof inputPayload.text === 'string' &&
    inputPayload.text.trim()
  ) {
    const voice = inputPayload.voice || {};

    dialogue = [{
      text: inputPayload.text,
      voice: voice.voiceId || voice.voiceModel || null,
      voiceModel: voice.voiceModel || voice.voiceId || null,
      gender: voice.gender,
      accent: voice.accent,
      language: voice.language,
      settings: voice.settings,
      emotion: voice.emotion
    }];
  }

  if (!dialogue.length) {
    throw new Error('Voice generation text is required.');
  }

  if (dialogue.length > MAX_DIALOGUE_LINES) {
    throw new Error('Too many dialogue lines.');
  }

  let totalTextLength = 0;

  return dialogue.map((line, index) => {
    if (!line || typeof line !== 'object') {
      throw new Error(`Invalid dialogue line ${index + 1}.`);
    }

    const text = cleanString(line.text);

    if (!text) {
      throw new Error(`Dialogue line ${index + 1} is empty.`);
    }

    if (text.length > MAX_TEXT_LENGTH) {
      throw new Error(
        `Dialogue line ${index + 1} exceeds the maximum length.`
      );
    }

    totalTextLength += text.length;

    if (totalTextLength > MAX_TOTAL_TEXT_LENGTH) {
      throw new Error('Total dialogue text exceeds the maximum length.');
    }

    const accent = cleanString(line.accent, 'American');
    const gender = normalizeGender(line.gender);
    const language = cleanString(line.language, 'English');

    if (!ALLOWED_ACCENTS.includes(accent)) {
      throw new Error(`Unsupported accent: ${accent}.`);
    }

    if (!ALLOWED_LANGUAGES.includes(language)) {
      throw new Error(`Unsupported language: ${language}.`);
    }

    const voiceModel =
      cleanString(line.voiceModel) ||
      cleanString(line.voice) ||
      'default';

    if (voiceModel.length > 150) {
      throw new Error('Voice model is too long.');
    }

    return {
      text,
      voice: voiceModel,
      voiceModel,
      gender,
      accent,
      language,
      emotion: cleanString(line.emotion),
      settings: normalizeVoiceSettings(line.settings)
    };
  });
}

// ============================================
// FILE HELPERS
// ============================================

function createAudioFileName(jobId, index) {
  return `voice-${jobId}-${index + 1}.wav`;
}

// ============================================
// PROCESS VOICE JOB
// ============================================

async function processVoiceJob({
  userId,
  jobId,
  projectId,
  sceneId,
  inputPayload = {}
} = {}) {
  if (!userId) {
    throw new Error('User ID is required for voice generation.');
  }

  if (!jobId) {
    throw new Error('Job ID is required for voice generation.');
  }

  const dialogue = normalizeDialogue(inputPayload);
  const audioAssets = [];

  for (let index = 0; index < dialogue.length; index++) {
    const line = dialogue[index];

    const speech = await generateSpeech({
      text: line.text,
      language: line.language,
      accent: line.accent,
      voiceModel: line.voiceModel,
      settings: line.settings,
      outputFormat: 'wav'
    });

    if (
      !speech ||
      !Buffer.isBuffer(speech.buffer) ||
      speech.buffer.length === 0
    ) {
      throw new Error(
        `Voice generation returned invalid audio for line ${index + 1}.`
      );
    }

    const fileName = createAudioFileName(jobId, index);
    const contentType = speech.contentType || 'audio/wav';

    if (contentType.split(';')[0].trim().toLowerCase() !== 'audio/wav') {
      throw new Error(
        `Voice generation returned an unsupported audio format for line ${index + 1}.`
      );
    }

    const saved = await mediaService.saveAudio({
      userId,
      fileName,
      contentType,
      buffer: speech.buffer
    });

    if (!saved || !saved.key) {
      throw new Error(
        `Unable to save generated audio for line ${index + 1}.`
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
      contentType,
      fileSize: saved.size || speech.buffer.length,
      duration: speech.duration,
      provider: speech.provider || 'piper'
    });

    audioAssets.push({
      ...asset,
      text: line.text,
      accent: line.accent,
      language: line.language,
      gender: line.gender,
      voiceModel: line.voiceModel,
      emotion: line.emotion || null
    });
  }

  return {
    success: true,
    jobId,
    userId,
    projectId: projectId || null,
    sceneId: sceneId || null,
    audioAssets
  };
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  normalizeDialogue,
  processVoiceJob
};
