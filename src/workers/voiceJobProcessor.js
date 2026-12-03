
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

function normalizeDialogue(inputPayload = {}) {
  let dialogue = [];

  if (Array.isArray(inputPayload.dialogue)) {
    dialogue = inputPayload.dialogue;
  } else if (
    typeof inputPayload.text === 'string' &&
    inputPayload.text.trim()
  ) {
    dialogue = [{
      text: inputPayload.text,
      voice: inputPayload.voice,
      gender: inputPayload.gender,
      accent: inputPayload.accent,
      language: inputPayload.language,
      voiceModel: inputPayload.voiceModel,
      settings: inputPayload.settings
    }];
  }

  if (!dialogue.length) {
    throw new Error('Voice generation text is required.');
  }

  if (dialogue.length > MAX_DIALOGUE_LINES) {
    throw new Error('Too many dialogue lines.');
  }

  return dialogue.map((line, index) => {
    if (!line || typeof line !== 'object') {
      throw new Error(`Invalid dialogue line ${index + 1}.`);
    }

    const text = String(line.text || '').trim();

    if (!text) {
      throw new Error(`Dialogue line ${index + 1} is empty.`);
    }

    if (text.length > MAX_TEXT_LENGTH) {
      throw new Error(
        `Dialogue line ${index + 1} exceeds the maximum length.`
      );
    }

    const accent = line.accent || 'American';
    const gender = line.gender || 'female';
    const language = line.language || 'English';

    if (!ALLOWED_ACCENTS.includes(accent)) {
      throw new Error(`Unsupported accent: ${accent}.`);
    }

    if (!ALLOWED_GENDERS.includes(gender)) {
      throw new Error(`Unsupported voice gender: ${gender}.`);
    }

    if (!ALLOWED_LANGUAGES.includes(language)) {
      throw new Error(`Unsupported language: ${language}.`);
    }

    return {
      text,
      voice: line.voice || null,
      gender,
      accent,
      language,
      voiceModel: line.voiceModel || line.voiceId || null,
      settings: {
        ...(line.settings || {}),
        ...(line.speed !== undefined
          ? { speed: line.speed }
          : {}),
        ...(line.pitch !== undefined
          ? { pitch: line.pitch }
          : {}),
        ...(line.volume !== undefined
          ? { volume: line.volume }
          : {}),
        ...(line.emotion !== undefined
          ? { emotion: line.emotion }
          : {})
      }
    };
  });
}

function createAudioFileName(jobId, index) {
  return `voice-${jobId}-${index + 1}.wav`;
}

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
      voice: line.voice,
      gender: line.gender,
      accent: line.accent,
      language: line.language,
      voiceModel: line.voiceModel,
      settings: line.settings,
      outputFormat: 'wav'
    });

    if (
      !speech ||
      !Buffer.isBuffer(speech.buffer)
    ) {
      throw new Error(
        `Voice generation returned invalid audio for line ${index + 1}.`
      );
    }

    const fileName = createAudioFileName(jobId, index);

    const contentType = speech.contentType || 'audio/wav';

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
      fileSize: saved.size,
      duration: speech.duration,
      provider: speech.provider || 'piper'
    });

    audioAssets.push({
      ...asset,
      text: line.text,
      accent: line.accent,
      language: line.language,
      gender: line.gender,
      voiceModel: line.voiceModel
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

module.exports = {
  normalizeDialogue,
  processVoiceJob
};
