
'use strict';

const { generateSpeech } = require('../services/voiceGeneration');
const { saveAudio } = require('../services/mediaService');

const MAX_DIALOGUE_LINES = 100;

const ALLOWED_ACCENTS = ['American', 'British'];

function parsePayload(payload) {
  if (!payload) {
    throw new Error('Voice job input payload is missing.');
  }

  if (typeof payload === 'string') {
    try {
      return JSON.parse(payload);
    } catch {
      throw new Error('Voice job input payload is invalid JSON.');
    }
  }

  if (typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Voice job input payload must be an object.');
  }

  return payload;
}

function normalizeAccent(value) {
  const accent = String(value || 'American').trim().toLowerCase();

  const match = ALLOWED_ACCENTS.find(
    item => item.toLowerCase() === accent
  );

  if (!match) {
    throw new Error('Only American and British accents are supported.');
  }

  return match;
}

function parseSettings(settings) {
  if (!settings) return {};

  if (typeof settings === 'string') {
    try {
      return JSON.parse(settings);
    } catch {
      throw new Error('Voice settings contain invalid JSON.');
    }
  }

  if (typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error('Voice settings must be an object.');
  }

  return settings;
}

function safeName(value) {
  return String(value || 'voice')
    .replace(/[^a-z0-9_-]/gi, '-')
    .replace(/-+/g, '-')
    .slice(0, 60);
}

function getVoiceProfile(profile = {}, fallback = {}) {
  const provider = String(
    profile.provider || fallback.provider || 'piper'
  ).toLowerCase();

  if (provider !== 'piper') {
    throw new Error('Only the Piper voice provider is supported.');
  }

  return {
    provider,
    accent: normalizeAccent(
      profile.accent || fallback.accent || 'American'
    ),
    language: profile.language || fallback.language || 'English',
    voiceModel:
      profile.voiceModel ||
      profile.voiceId ||
      fallback.voiceModel ||
      fallback.voiceId ||
      'default',
    settings: parseSettings(
      profile.settings ||
      profile.voiceSettings ||
      fallback.settings
    ),
    characterId:
      profile.characterId ||
      fallback.characterId ||
      null
  };
}

async function generateAndSaveLine({
  userId,
  text,
  profile,
  fallback,
  projectId,
  sceneId,
  lineNumber,
  characterName
}) {
  const speechText = String(text || '').trim();

  if (!speechText) {
    throw new Error(`Dialogue line ${lineNumber} has no text.`);
  }

  const voice = getVoiceProfile(profile, fallback);

  // Match the actual voiceGeneration.js interface.
  const generated = await generateSpeech({
    text: speechText,
    characterId: voice.characterId,
    language: voice.language,
    accent: voice.accent,
    voiceModel: voice.voiceModel,
    settings: voice.settings
  }, {
    provider: voice.provider
  });

  if (
    !generated ||
    !generated.success ||
    !generated.audio ||
    !Buffer.isBuffer(generated.audio)
  ) {
    throw new Error(
      `Voice provider returned invalid audio for line ${lineNumber}.`
    );
  }

  const fileName = [
    'voice',
    safeName(projectId),
    safeName(sceneId),
    String(lineNumber).padStart(3, '0'),
    safeName(characterName),
    `${Date.now()}.wav`
  ].join('-');

  // Match the recovered mediaService.js interface.
  const saved = await saveAudio({
    userId,
    fileName,
    contentType: generated.contentType || 'audio/wav',
    buffer: generated.audio
  });

  if (!saved || !saved.key) {
    throw new Error(
      `Unable to save audio for dialogue line ${lineNumber}.`
    );
  }

  return {
    lineNumber,
    characterId: voice.characterId,
    characterName: characterName || null,
    text: speechText,
    provider: generated.provider || 'piper',
    accent: generated.accent,
    language: generated.language,
    duration: generated.duration,
    storageKey: saved.key,
    contentType: saved.contentType || generated.contentType || 'audio/wav',
    fileSize: saved.size || generated.audio.length
  };
}

async function processVoiceJob({ userId, inputPayload }) {
  if (!userId) {
    throw new Error('Voice job is missing its user ID.');
  }

  const payload = parsePayload(inputPayload);

  // Multi-character dialogue
  if (Array.isArray(payload.lines)) {
    if (!payload.lines.length) {
      throw new Error('Dialogue contains no lines.');
    }

    if (payload.lines.length > MAX_DIALOGUE_LINES) {
      throw new Error(
        `Dialogue cannot exceed ${MAX_DIALOGUE_LINES} lines.`
      );
    }

    const audioAssets = [];

    // Sequential processing preserves the dialogue order and
    // avoids overwhelming a shared Piper worker.
    for (let index = 0; index < payload.lines.length; index += 1) {
      const line = payload.lines[index];

      const profile = line.voiceProfile || line.voice || {};

      const result = await generateAndSaveLine({
        userId,
        text: line.text,
        profile: {
          ...profile,
          characterId: line.characterId || profile.characterId
        },
        projectId: payload.projectId,
        sceneId: payload.sceneId,
        lineNumber: index + 1,
        characterName:
          line.characterName ||
          profile.characterName ||
          profile.name ||
          `Character ${index + 1}`
      });

      audioAssets.push(result);
    }

    return {
      success: true,
      type: 'dialogue',
      projectId: payload.projectId || null,
      sceneId: payload.sceneId || null,
      totalLines: audioAssets.length,
      audioAssets
    };
  }

  // Single-character speech
  const profile = payload.voice || payload.voiceProfile || {};

  const result = await generateAndSaveLine({
    userId,
    text: payload.text,
    profile: {
      ...profile,
      characterId: payload.characterId || profile.characterId
    },
    fallback: {
      provider: payload.provider || 'piper',
      accent: payload.accent,
      language: payload.language,
      voiceModel: payload.voiceModel,
      settings: payload.settings,
      characterId: payload.characterId
    },
    projectId: payload.projectId,
    sceneId: payload.sceneId,
    lineNumber: 1,
    characterName: payload.characterName || 'Speech'
  });

  return {
    success: true,
    type: 'speech',
    projectId: payload.projectId || null,
    sceneId: payload.sceneId || null,
    totalLines: 1,
    audioAssets: [result]
  };
}

module.exports = {
  processVoiceJob
};
