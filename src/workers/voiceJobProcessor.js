
'use strict';

const { generateSpeech } = require('../services/voiceGeneration');
const { saveAudio } = require('../services/mediaService');

const ALLOWED_ACCENTS = new Set(['american', 'british']);

function parsePayload(payload) {
  if (!payload) {
    throw new Error('Voice job has no input payload.');
  }

  if (typeof payload === 'string') {
    try {
      return JSON.parse(payload);
    } catch {
      throw new Error('Voice job input payload is not valid JSON.');
    }
  }

  return payload;
}

function normalizeAccent(accent) {
  const value = String(accent || 'american').trim().toLowerCase();

  if (!ALLOWED_ACCENTS.has(value)) {
    throw new Error(
      'Unsupported voice accent. Only American and British English are available.'
    );
  }

  return value;
}

function normalizeSettings(settings) {
  if (!settings) return {};

  if (typeof settings === 'string') {
    try {
      return JSON.parse(settings);
    } catch {
      return {};
    }
  }

  return typeof settings === 'object' && !Array.isArray(settings)
    ? settings
    : {};
}

function safeFilePart(value) {
  return String(value || 'voice')
    .replace(/[^a-z0-9_-]/gi, '-')
    .replace(/-+/g, '-')
    .slice(0, 60);
}

function getVoiceDetails(profile = {}, fallback = {}) {
  const accent = normalizeAccent(
    profile.accent || fallback.accent || 'american'
  );

  return {
    accent,
    language: profile.language || fallback.language || 'en',
    voiceModel:
      profile.voiceModel ||
      profile.voiceId ||
      fallback.voiceModel ||
      fallback.voiceId ||
      'default',
    settings: normalizeSettings(
      profile.settings || profile.voiceSettings || fallback.settings
    ),
    characterId: profile.characterId || fallback.characterId || null
  };
}

async function generateAndSaveLine({
  userId,
  text,
  profile,
  fallback,
  lineNumber,
  projectId,
  sceneId
}) {
  const cleanText = String(text || '').trim();

  if (!cleanText) {
    throw new Error(`Dialogue line ${lineNumber} has no text.`);
  }

  const voice = getVoiceDetails(profile, fallback);

  const generated = await generateSpeech({
    text: cleanText,
    language: voice.language,
    accent: voice.accent,
    voiceModel: voice.voiceModel,
    settings: voice.settings,
    characterId: voice.characterId,
    outputFormat: 'wav'
  });

  if (!generated || !generated.audio) {
    throw new Error(
      `Piper did not return audio for dialogue line ${lineNumber}.`
    );
  }

  const characterName =
    profile.characterName ||
    profile.name ||
    `Character ${lineNumber}`;

  const fileName = [
    'voice',
    safeFilePart(projectId),
    safeFilePart(sceneId),
    String(lineNumber).padStart(3, '0'),
    safeFilePart(characterName),
    `${Date.now()}.wav`
  ].join('-');

  const savedAsset = await saveAudio({
    userId,
    fileName,
    contentType: generated.contentType || 'audio/wav',
    buffer: generated.audio
  });

  return {
    lineNumber,
    characterId: voice.characterId,
    characterName,
    text: cleanText,
    accent: voice.accent,
    language: voice.language,
    duration: generated.duration || null,
    contentType: generated.contentType || 'audio/wav',
    asset: savedAsset
  };
}

async function processVoiceJob({ userId, inputPayload }) {
  if (!userId) {
    throw new Error('Voice job is missing its user ID.');
  }

  const payload = parsePayload(inputPayload);

  // Multi-character dialogue job
  if (Array.isArray(payload.lines)) {
    if (payload.lines.length === 0) {
      throw new Error('Dialogue job contains no lines.');
    }

    const results = [];

    // Generate sequentially to preserve dialogue order and avoid
    // overwhelming a small or shared Piper worker.
    for (let index = 0; index < payload.lines.length; index += 1) {
      const line = payload.lines[index];

      const profile = line.voiceProfile || line.voice || {};

      const result = await generateAndSaveLine({
        userId,
        text: line.text,
        profile: {
          ...profile,
          characterId: line.characterId || profile.characterId,
          characterName:
            line.characterName || profile.characterName || profile.name
        },
        lineNumber: index + 1,
        projectId: payload.projectId,
        sceneId: payload.sceneId
      });

      results.push(result);
    }

    return {
      success: true,
      type: 'dialogue',
      projectId: payload.projectId || null,
      sceneId: payload.sceneId || null,
      totalLines: results.length,
      audioAssets: results
    };
  }

  // Single-character speech job
  const voiceProfile = payload.voice || payload.voiceProfile || {};

  const result = await generateAndSaveLine({
    userId,
    text: payload.text,
    profile: {
      ...voiceProfile,
      characterId: payload.characterId || voiceProfile.characterId
    },
    fallback: {
      accent: payload.accent,
      language: payload.language,
      voiceModel: payload.voiceModel,
      settings: payload.settings,
      characterId: payload.characterId
    },
    lineNumber: 1,
    projectId: payload.projectId,
    sceneId: payload.sceneId
  });

  return {
    success: true,
    type: 'speech',
    projectId: payload.projectId || null,
    sceneId: payload.sceneId || null,
    audioAssets: [result]
  };
}

module.exports = {
  processVoiceJob
};
