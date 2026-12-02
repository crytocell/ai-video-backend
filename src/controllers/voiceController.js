
const { getTable } = require('../config/database');

const VOICE_TABLE = 'CHARACTER_VOICES';
const CHARACTER_TABLE = 'CHARACTERS';

const allowedAccents = [
  'American',
  'British',
  'Nigerian',
  'Neutral'
];

const allowedProviders = [
  'piper',
  'xtts',
  'custom'
];

function getUserId(req) {
  const userId = req.user?.id || req.user?.userId || req.user?.user_id;

  if (!userId) {
    const error = new Error('Authenticated user could not be identified.');
    error.statusCode = 401;
    throw error;
  }

  return userId;
}

function formatVoice(record) {
  const fields = record.fields || {};

  let settings = {};

  try {
    settings = fields.VoiceSettings
      ? JSON.parse(fields.VoiceSettings)
      : {};
  } catch {
    settings = {};
  }

  return {
    id: record.id,
    characterId: fields.CharacterId || null,
    provider: fields.Provider || 'piper',
    voiceModel: fields.VoiceModel || '',
    accent: fields.Accent || 'Neutral',
    settings,
    createdAt: fields.CreatedAt || null
  };
}

function validateVoiceInput(body, isUpdate = false) {
  const errors = [];
  const input = {};

  const provider = body.provider ?? body.Provider;
  const voiceModel = body.voiceModel ?? body.VoiceModel;
  const accent = body.accent ?? body.Accent;
  const settings = body.settings ?? body.VoiceSettings;

  if (!isUpdate || provider !== undefined) {
    if (!allowedProviders.includes(provider)) {
      errors.push('Provider must be piper, xtts, or custom.');
    } else {
      input.Provider = provider;
    }
  }

  if (!isUpdate || voiceModel !== undefined) {
    if (
      typeof voiceModel !== 'string' ||
      !voiceModel.trim() ||
      voiceModel.length > 150
    ) {
      errors.push('A valid voice model is required (maximum 150 characters).');
    } else {
      input.VoiceModel = voiceModel.trim();
    }
  }

  if (!isUpdate || accent !== undefined) {
    if (!allowedAccents.includes(accent)) {
      errors.push('Accent must be American, British, Nigerian, or Neutral.');
    } else {
      input.Accent = accent;
    }
  }

  if (settings !== undefined) {
    if (
      !settings ||
      typeof settings !== 'object' ||
      Array.isArray(settings)
    ) {
      errors.push('Voice settings must be an object.');
    } else {
      const allowedSettings = ['speed', 'pitch', 'volume'];
      const cleanSettings = {};

      for (const key of allowedSettings) {
        if (settings[key] === undefined) continue;

        const value = Number(settings[key]);

        if (!Number.isFinite(value)) {
          errors.push(`${key} must be a valid number.`);
          continue;
        }

        if (key === 'speed' && (value < 0.5 || value > 2)) {
          errors.push('Speed must be between 0.5 and 2.');
        } else if (key === 'pitch' && (value < -12 || value > 12)) {
          errors.push('Pitch must be between -12 and 12.');
        } else if (key === 'volume' && (value < 0 || value > 1)) {
          errors.push('Volume must be between 0 and 1.');
        } else {
          cleanSettings[key] = value;
        }
      }

      input.VoiceSettings = JSON.stringify(cleanSettings);
    }
  }

  if (errors.length) {
    const error = new Error(errors.join(' '));
    error.statusCode = 400;
    throw error;
  }

  return input;
}

async function getOwnedCharacter(characterId, userId) {
  if (!characterId) {
    const error = new Error('Character ID is required.');
    error.statusCode = 400;
    throw error;
  }

  const character = await getTable(CHARACTER_TABLE).find(characterId);

  if (character.fields.UserId !== userId) {
    const error = new Error('Character not found.');
    error.statusCode = 404;
    throw error;
  }

  return character;
}

// CREATE A VOICE PROFILE
async function createVoice(req, res, next) {
  try {
    const userId = getUserId(req);
    const characterId = req.body.characterId || req.body.CharacterId;

    const character = await getOwnedCharacter(characterId, userId);
    const input = validateVoiceInput(req.body || {});

    const record = await getTable(VOICE_TABLE).create({
      UserId: userId,
      CharacterId: character.id,
      Provider: input.Provider,
      VoiceModel: input.VoiceModel,
      Accent: input.Accent,
      VoiceSettings: input.VoiceSettings || '{}',
      CreatedAt: new Date().toISOString()
    });

    // Link the new voice profile to its character.
    await getTable(CHARACTER_TABLE).update(character.id, {
      VoiceId: record.id
    });

    return res.status(201).json({
      success: true,
      message: 'Voice profile created successfully.',
      voice: formatVoice(record)
    });
  } catch (error) {
    next(error);
  }
}

// GET VOICE PROFILES FOR A CHARACTER
async function getCharacterVoices(req, res, next) {
  try {
    const userId = getUserId(req);
    const { characterId } = req.params;

    await getOwnedCharacter(characterId, userId);

    const records = await getTable(VOICE_TABLE)
      .select({
        filterByFormula:
          `AND({UserId}='${userId}', {CharacterId}='${characterId}')`,
        sort: [{ field: 'CreatedAt', direction: 'desc' }],
        maxRecords: 100
      })
      .all();

    return res.status(200).json({
      success: true,
      count: records.length,
      voices: records.map(formatVoice)
    });
  } catch (error) {
    next(error);
  }
}

// GET ONE VOICE PROFILE
async function getVoice(req, res, next) {
  try {
    const userId = getUserId(req);
    const { voiceId } = req.params;

    const record = await getTable(VOICE_TABLE).find(voiceId);

    if (record.fields.UserId !== userId) {
      return res.status(404).json({
        success: false,
        message: 'Voice profile not found.'
      });
    }

    return res.status(200).json({
      success: true,
      voice: formatVoice(record)
    });
  } catch (error) {
    next(error);
  }
}

// UPDATE A VOICE PROFILE
async function updateVoice(req, res, next) {
  try {
    const userId = getUserId(req);
    const { voiceId } = req.params;

    const table = getTable(VOICE_TABLE);
    const existing = await table.find(voiceId);

    if (existing.fields.UserId !== userId) {
      return res.status(404).json({
        success: false,
        message: 'Voice profile not found.'
      });
    }

    const input = validateVoiceInput(req.body || {}, true);

    if (!Object.keys(input).length) {
      return res.status(400).json({
        success: false,
        message: 'Provide at least one voice field to update.'
      });
    }

    const updated = await table.update(voiceId, input);

    return res.status(200).json({
      success: true,
      message: 'Voice profile updated successfully.',
      voice: formatVoice(updated)
    });
  } catch (error) {
    next(error);
  }
}

// DELETE A VOICE PROFILE
async function deleteVoice(req, res, next) {
  try {
    const userId = getUserId(req);
    const { voiceId } = req.params;

    const table = getTable(VOICE_TABLE);
    const existing = await table.find(voiceId);

    if (existing.fields.UserId !== userId) {
      return res.status(404).json({
        success: false,
        message: 'Voice profile not found.'
      });
    }

    await table.destroy(voiceId);

    // Remove the character's reference to the deleted voice.
    const characterId = existing.fields.CharacterId;

    if (characterId) {
      const character = await getTable(CHARACTER_TABLE).find(characterId);

      if (
        character.fields.UserId === userId &&
        character.fields.VoiceId === voiceId
      ) {
        await getTable(CHARACTER_TABLE).update(characterId, {
          VoiceId: ''
        });
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Voice profile deleted successfully.'
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  createVoice,
  getCharacterVoices,
  getVoice,
  updateVoice,
  deleteVoice
};
