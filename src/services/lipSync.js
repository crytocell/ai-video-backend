
const lipSyncProvider = require('../providers/lipsync/lipsyncProvider');

const MAX_AUDIO_SIZE = 20 * 1024 * 1024;
const MAX_VIDEO_SIZE = 100 * 1024 * 1024;

function validateMedia(media, name, maxSize) {
  if (!media || !Buffer.isBuffer(media.buffer)) {
    throw new Error(`${name} must contain a media buffer.`);
  }

  if (!media.buffer.length || media.buffer.length > maxSize) {
    throw new Error(`${name} is empty or exceeds the size limit.`);
  }

  if (!media.contentType) {
    throw new Error(`${name} content type is required.`);
  }
}

function validateAudio(audio) {
  validateMedia(audio, 'Audio', MAX_AUDIO_SIZE);

  if (!['audio/wav', 'audio/mpeg'].includes(audio.contentType)) {
    throw new Error('Audio must be WAV or MP3.');
  }
}

function validateVideo(video) {
  validateMedia(video, 'Video', MAX_VIDEO_SIZE);

  if (!['video/mp4', 'video/webm'].includes(video.contentType)) {
    throw new Error('Video must be MP4 or WebM.');
  }
}

async function synchronizeDialogue(input) {
  if (!input || !input.audio || !input.video) {
    throw new Error('Both audio and video are required.');
  }

  validateAudio(input.audio);
  validateVideo(input.video);

  const characterId = String(input.characterId || '').trim();

  if (!characterId) {
    throw new Error('Character ID is required.');
  }

  const result = await lipSyncProvider.synchronize({
    audio: input.audio.buffer,
    audioContentType: input.audio.contentType,
    video: input.video.buffer,
    videoContentType: input.video.contentType,
    characterId,
    options: {
      enhanceFace: input.enhanceFace !== false,
      preserveIdentity: true
    }
  });

  if (!result || !Buffer.isBuffer(result.video)) {
    throw new Error('Lip-sync provider returned no video.');
  }

  if (result.video.length > MAX_VIDEO_SIZE) {
    throw new Error('Lip-synced video exceeds the size limit.');
  }

  return {
    success: true,
    characterId,
    video: result.video,
    contentType: result.contentType || 'video/mp4',
    provider: result.provider || 'configured-lipsync-worker'
  };
}

async function synchronizeDialogueLines(input) {
  if (!input || !Array.isArray(input.lines) || !input.lines.length) {
    throw new Error('Dialogue lines are required.');
  }

  if (input.lines.length > 100) {
    throw new Error('A maximum of 100 dialogue lines is supported.');
  }

  const results = [];

  for (const line of input.lines) {
    const result = await synchronizeDialogue({
      audio: line.audio,
      video: line.video,
      characterId: line.characterId,
      enhanceFace: input.enhanceFace
    });

    results.push({
      lineId: line.lineId || null,
      characterId: line.characterId,
      ...result
    });
  }

  return {
    success: true,
    totalLines: results.length,
    results
  };
}

module.exports = {
  synchronizeDialogue,
  synchronizeDialogueLines
};
