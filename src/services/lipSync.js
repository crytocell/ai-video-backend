
'use strict';

const env = require('../config/env');

const DEFAULT_TIMEOUT = 900000;
const MAX_DIALOGUE_LINES = 100;
const MAX_TEXT_LENGTH = 3000;

// ============================================
// CONFIGURATION
// ============================================

function getWorkerUrl() {
  const url = String(
    env.LIPSYNC_WORKER_URL || ''
  ).trim();

  if (!url) {
    throw new Error(
      'Lip-sync worker is not configured.'
    );
  }

  let parsed;

  try {
    parsed = new URL(url);
  } catch {
    throw new Error(
      'Lip-sync worker URL is invalid.'
    );
  }

  const local = [
    'localhost',
    '127.0.0.1',
    '::1'
  ].includes(parsed.hostname);

  if (
    parsed.protocol !== 'https:' &&
    !(local && parsed.protocol === 'http:')
  ) {
    throw new Error(
      'Lip-sync worker must use HTTPS outside localhost.'
    );
  }

  return url.replace(/\/+$/, '');
}

function getTimeout() {
  const configured = Number(env.RENDER_TIMEOUT_MS);

  return Number.isFinite(configured) && configured > 0
    ? configured
    : DEFAULT_TIMEOUT;
}

// ============================================
// INPUT VALIDATION
// ============================================

function validateInput({
  videoUrl,
  audioUrl,
  dialogue,
  characterId
}) {
  if (
    typeof videoUrl !== 'string' ||
    !videoUrl.trim()
  ) {
    throw new Error('A video URL is required.');
  }

  if (
    typeof audioUrl !== 'string' ||
    !audioUrl.trim()
  ) {
    throw new Error('An audio URL is required.');
  }

  if (
    typeof characterId !== 'string' ||
    !characterId.trim()
  ) {
    throw new Error('A character ID is required.');
  }

  if (
    !Array.isArray(dialogue) ||
    dialogue.length === 0 ||
    dialogue.length > MAX_DIALOGUE_LINES
  ) {
    throw new Error(
      `Dialogue must contain between 1 and ${MAX_DIALOGUE_LINES} lines.`
    );
  }

  return dialogue.map((line, index) => {
    if (!line || typeof line !== 'object') {
      throw new Error(
        `Dialogue line ${index + 1} is invalid.`
      );
    }

    const text = String(line.text || '').trim();

    if (
      !text ||
      text.length > MAX_TEXT_LENGTH
    ) {
      throw new Error(
        `Dialogue line ${index + 1} has invalid text.`
      );
    }

    const startTime = Number(line.startTime);
    const endTime = Number(line.endTime);

    if (
      !Number.isFinite(startTime) ||
      !Number.isFinite(endTime) ||
      startTime < 0 ||
      endTime <= startTime ||
      endTime > 30
    ) {
      throw new Error(
        `Dialogue line ${index + 1} has invalid timing.`
      );
    }

    return {
      characterId,
      text,
      startTime,
      endTime
    };
  });
}

// ============================================
// SUBMIT LIP-SYNC JOB
// ============================================

async function submitLipSync({
  videoUrl,
  audioUrl,
  dialogue,
  characterId,
  characterImageUrl,
  settings = {}
} = {}) {
  const normalizedDialogue = validateInput({
    videoUrl,
    audioUrl,
    dialogue,
    characterId
  });

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    getTimeout()
  );

  try {
    const headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    };

    if (env.WORKER_SECRET) {
      headers['X-Worker-Secret'] = env.WORKER_SECRET;
    }

    const response = await fetch(getWorkerUrl(), {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        videoUrl,
        audioUrl,
        dialogue: normalizedDialogue,
        characterId,
        characterImageUrl: characterImageUrl || null,
        settings: {
          preserveOriginalAudio:
            settings.preserveOriginalAudio === true,
          syncMode:
            settings.syncMode === 'precise'
              ? 'precise'
              : 'standard'
        }
      })
    });

    const result = await response.json();

    if (!response.ok || result.success === false) {
      throw new Error(
        result.message ||
        result.error ||
        `Lip-sync worker returned HTTP ${response.status}.`
      );
    }

    const taskId =
      result.taskId ||
      result.jobId ||
      result.id;

    if (!taskId) {
      throw new Error(
        'Lip-sync worker did not return a task ID.'
      );
    }

    return {
      success: true,
      taskId,
      status: result.status || 'queued',
      provider: result.provider || 'lip-sync-worker'
    };

  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(
        'Lip-sync worker request timed out.'
      );
    }

    throw error;

  } finally {
    clearTimeout(timeout);
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  submitLipSync,
  validateInput
};
