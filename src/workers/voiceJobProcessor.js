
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

function normalizeText(value) {
  if (typeof value !== 'string') {
    throw new Error('Dialogue text must be a string.');
  }

  const text = value.trim();

  if (!text) {
    throw new Error('Dialogue text cannot be empty.');
  }

  if (text.length > MAX_TEXT_LENGTH) {
    throw new Error(
      `Dialogue text cannot exceed ${MAX_TEXT_LENGTH} characters.`
    );
  }

  return text;
}

function normalizeAccent(value) {
  const accent = value || 'American';

  if (!ALLOWED_ACCENTS.includes(accent)) {
    throw new Error(
      'Only American and British English accents are supported.'
    );
  }

  return accent;
}

function normalizeGender(value) {
  const gender = String(value || 'female').toLowerCase();

  if (!ALLOWED_GENDERS.includes(gender)) {
    throw new Error('Voice gender must be male or female.');
  }

  return gender;
}

function normalizeLanguage(value) {
  const language = value || 'English';

  if (!ALLOWED_LANGUAGES.includes(language)) {
    throw new Error('Only English is currently supported.');
  }

  return language;
}

function getAudioExtension(contentType) {
  const type = String(contentType || '').toLowerCase();

  if (type.includes('wav')) return 'wav';
  if (type.includes('mpeg') || type.includes('mp3')) return 'mp3';
  if (type.includes('mp4')) return 'm4a';
  if (type.includes('ogg')) return 'ogg';

  return 'wav';
}

function normalizeDialogue(inputPayload = {}) {
  let dialogue = inputPayload.dialogue;

  if (!Array.isArray(dialogue)) {
    if (typeof inputPayload.text === 'string') {
      dialogue = [
        {
          text: inputPayload.text
        }
      ];
    } else {
      throw new Error(
        'Provide dialogue lines or a text value.'
      );
    }
  }

  if (dialogue.length === 0) {
    throw new Error('At least one dialogue line is required.');
  }

  if (dialogue.length > MAX_DIALOGUE_LINES) {
    throw new Error(
      `A maximum of ${MAX_DIALOGUE_LINES} dialogue lines is allowed.`
    );
  }

  return dialogue.map((line, index) => {
    if (!line || typeof line !== 'object') {
      throw new Error(`Invalid dialogue line at position ${index + 1}.`);
    }

    return {
      text: normalizeText(line.text),
      characterId: line.characterId || null,
      voiceId: line.voiceId || null,
      accent: normalizeAccent(line.accent || inputPayload.accent),
      gender: normalizeGender(line.gender || inputPayload.gender),
      language: normalizeLanguage(
        line.language || inputPayload.language
      ),
      age: line.age || inputPayload.age || null,
      emotion: line.emotion || inputPayload.emotion || null,
      speed: line.speed ?? inputPayload.speed,
      pitch: line.pitch ?? inputPayload.pitch,
      volume: line.volume ?? inputPayload.volume
    };
  });
}

async function processVoiceJob({
  userId,
  jobId,
  projectId = null,
  sceneId = null,
  inputPayload = {}
} = {}) {
  if (!userId) {
    throw new Error('User ID is required for voice generation.');
  }

  if (!jobId) {
    throw new Error('Job ID is required for voice generation.');
  }

  const lines = normalizeDialogue(inputPayload);

  const audioAssets = [];
  let totalDuration = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];

    const generatedAudio = await generateSpeech({
      text: line.text,
      accent: line.accent,
      gender: line.gender,
      language: line.language,
      voiceId: line.voiceId,
      age: line.age,
      emotion: line.emotion,
      speed: line.speed,
      pitch: line.pitch,
      volume: line.volume
    });

    if (
      !generatedAudio ||
      !Buffer.isBuffer(generatedAudio.buffer) ||
      generatedAudio.buffer.length === 0
    ) {
      throw new Error(
        `Voice provider returned invalid audio for line ${index + 1}.`
      );
    }

    const contentType =
      generatedAudio.contentType || 'audio/wav';

    const extension = getAudioExtension(contentType);

    const fileName =
      `voice-${jobId}-${index + 1}.${extension}`;

    const savedAudio = await mediaService.saveAudio({
      userId,
      fileName,
      contentType,
      buffer: generatedAudio.buffer
    });

    const asset = await assetService.createGeneratedAsset({
      name: `Voice line ${index + 1}`,
      userId,
      projectId,
      jobId,
      sceneId,
      characterId: line.characterId,
      type: 'audio',
      storageKey: savedAudio.key,
      contentType: savedAudio.contentType || contentType,
      fileSize: savedAudio.size,
      duration: generatedAudio.duration || null,
      provider: generatedAudio.provider || 'piper'
    });

    const duration = Number(generatedAudio.duration) || 0;

    totalDuration += duration;

    audioAssets.push({
      id: asset.id,
      name: asset.name,
      characterId: line.characterId,
      storageKey: savedAudio.key,
      contentType: savedAudio.contentType || contentType,
      fileSize: savedAudio.size,
      duration,
      accent: line.accent,
      gender: line.gender,
      voiceId: generatedAudio.voiceId || line.voiceId || null
    });
  }

  return {
    success: true,
    type: 'voice',
    jobId,
    projectId,
    sceneId,
    totalLines: audioAssets.length,
    totalDuration,
    audioAssets
  };
}

module.exports = {
  processVoiceJob,
  normalizeDialogue,
  getAudioExtension
};
