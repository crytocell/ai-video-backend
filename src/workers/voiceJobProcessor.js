
'use strict';

const { generateSpeech } = require('../services/voiceGeneration');
const mediaService = require('../services/mediaService');
const assetService = require('../services/assetService');

function safeFileName(value) {
  return String(value || 'dialogue')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 80);
}

async function processVoiceJob({
  userId,
  inputPayload = {},
  jobId
}) {
  if (!userId) {
    throw new Error('User ID is required for voice generation.');
  }

  const dialogue = Array.isArray(inputPayload.dialogue)
    ? inputPayload.dialogue
    : [];

  const lines = dialogue.length
    ? dialogue
    : [{
        text: inputPayload.text,
        characterId: inputPayload.characterId,
        voiceId: inputPayload.voiceId,
        accent: inputPayload.accent,
        gender: inputPayload.gender,
        speed: inputPayload.speed,
        pitch: inputPayload.pitch,
        volume: inputPayload.volume
      }];

  if (!lines.length || lines.some(line =>
    !line || typeof line.text !== 'string' || !line.text.trim()
  )) {
    throw new Error('Valid dialogue text is required.');
  }

  const audioAssets = [];
  let totalDuration = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];

    const generatedAudio = await generateSpeech({
      text: line.text,
      voiceId: line.voiceId || inputPayload.voiceId,
      accent: line.accent || inputPayload.accent || 'American',
      gender: line.gender || inputPayload.gender || 'female',
      speed: line.speed ?? inputPayload.speed,
      pitch: line.pitch ?? inputPayload.pitch,
      volume: line.volume ?? inputPayload.volume,
      age: line.age || inputPayload.age,
      emotion: line.emotion || inputPayload.emotion,
      language: 'English'
    });

    if (
      !generatedAudio ||
      !Buffer.isBuffer(generatedAudio.buffer)
    ) {
      throw new Error(`Voice generation failed for dialogue line ${index + 1}.`);
    }

    const fileName = `${safeFileName(
      inputPayload.projectId || 'project'
    )}_voice_${index + 1}.wav`;

    const saved = await mediaService.saveAudio({
      userId,
      fileName,
      contentType: generatedAudio.contentType || 'audio/wav',
      buffer: generatedAudio.buffer
    });

    const asset = await assetService.createGeneratedAsset({
      name: fileName,
      userId,
      projectId: inputPayload.projectId,
      jobId,
      sceneId: line.sceneId || inputPayload.sceneId,
      characterId: line.characterId || inputPayload.characterId,
      type: 'audio',
      storageKey: saved.key,
      contentType: saved.contentType,
      fileSize: saved.size,
      duration: generatedAudio.duration,
      provider: generatedAudio.provider || 'piper'
    });

    totalDuration += Number(generatedAudio.duration) || 0;

    audioAssets.push({
      ...asset,
      storageKey: saved.key
    });
  }

  return {
    success: true,
    type: 'voice',
    projectId: inputPayload.projectId || null,
    sceneId: inputPayload.sceneId || null,
    totalLines: lines.length,
    totalDuration,
    audioAssets
  };
}

module.exports = {
  processVoiceJob
};
