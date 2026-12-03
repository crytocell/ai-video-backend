
'use strict';

const { getTable } = require('../config/database');

const MAX_DIALOGUE_LINES = 100;
const MAX_TEXT_LENGTH = 3000;
const MAX_TOTAL_TEXT_LENGTH = 30000;

const ALLOWED_ACCENTS = ['American', 'British'];
const ALLOWED_GENDERS = ['Male', 'Female', 'Neutral'];

function escapeFormula(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function getUserId(req) {
  const userId =
    req.user?.id ||
    req.user?.userId ||
    req.user?.user_id;

  if (!userId) {
    const error = new Error('Authentication is required.');
    error.statusCode = 401;
    throw error;
  }

  return String(userId);
}

function cleanString(value, field, maxLength = 200) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field} is required.`);
  }

  const result = value.trim();

  if (result.length > maxLength) {
    throw new Error(`${field} cannot exceed ${maxLength} characters.`);
  }

  return result;
}

function normalizeAccent(value) {
  const accent = String(value || 'American').trim().toLowerCase();

  const match = ALLOWED_ACCENTS.find(
    item => item.toLowerCase() === accent
  );

  if (!match) {
    throw new Error(
      'Only American and British English accents are supported.'
    );
  }

  return match;
}

function normalizeGender(value) {
  const gender = String(value || 'Neutral').trim().toLowerCase();

  const match = ALLOWED_GENDERS.find(
    item => item.toLowerCase() === gender
  );

  if (!match) {
    throw new Error('Gender must be Male, Female, or Neutral.');
  }

  return match;
}

function normalizeSettings(settings = {}) {
  if (typeof settings === 'string') {
    try {
      settings = JSON.parse(settings);
    } catch {
      throw new Error('Voice settings must contain valid JSON.');
    }
  }

  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error('Voice settings must be an object.');
  }

  const speed = Number(settings.speed ?? 1);
  const pitch = Number(settings.pitch ?? 0);
  const volume = Number(settings.volume ?? 1);

  if (!Number.isFinite(speed) || speed < 0.5 || speed > 2) {
    throw new Error('Voice speed must be between 0.5 and 2.');
  }

  if (!Number.isFinite(pitch) || pitch < -12 || pitch > 12) {
    throw new Error('Voice pitch must be between -12 and 12.');
  }

  if (!Number.isFinite(volume) || volume < 0 || volume > 1) {
    throw new Error('Voice volume must be between 0 and 1.');
  }

  return { speed, pitch, volume };
}

function serializeVoice(record) {
  if (!record) return null;

  const fields = record.fields || {};

  let settings = {};

  try {
    settings = JSON.parse(fields.VoiceSettings || '{}');
  } catch {
    settings = {};
  }

  return {
    id: record.id,
    name: fields.Name || '',
    characterId: fields.CharacterId || null,
    provider: fields.Provider || 'piper',
    voiceModel: fields.VoiceModel || 'default',
    voiceId: fields.VoiceId || 'default',
    accent: fields.Accent || 'American',
    gender: fields.Gender || 'Neutral',
    age: fields.Age || null,
    emotion: fields.Emotion || 'Neutral',
    language: fields.Language || 'English',
    settings
  };
}

async function findOwnedRecord(tableName, recordId, userId) {
  if (!recordId) return null;

  let record;

  try {
    record = await getTable(tableName).find(String(recordId));
  } catch (error) {
    // Only treat a genuine missing Airtable record as not found.
    // Database and network failures must not silently become 404s.
    if (
      error.statusCode === 404 ||
      error.status === 404 ||
      error.error === 'NOT_FOUND'
    ) {
      return null;
    }

    throw error;
  }

  if (String(record.fields.UserId || '') !== String(userId)) {
    return null;
  }

  return record;
}

async function findCharacterProfile(profileId, userId, characterId) {
  if (!profileId) return null;

  const profile = await findOwnedRecord(
    'CHARACTER_VOICES',
    profileId,
    userId
  );

  if (!profile) return null;

  if (String(profile.fields.CharacterId || '') !== String(characterId)) {
    return null;
  }

  return profile;
}

async function getProfilesForCharacter(characterId, userId) {
  const formula =
    `AND({UserId}='${escapeFormula(userId)}',` +
    `{CharacterId}='${escapeFormula(characterId)}')`;

  const records = await getTable('CHARACTER_VOICES')
    .select({
      filterByFormula: formula,
      sort: [{ field: 'CreatedAt', direction: 'desc' }],
      maxRecords: 100
    })
    .firstPage();

  return records;
}

function handleError(res, error) {
  const status = error.statusCode || error.status || 400;

  return res.status(status).json({
    success: false,
    message: error.message || 'The request could not be completed.'
  });
}

// ============================================
// CREATE VOICE PROFILE
// POST /api/voices/profiles
// ============================================

async function createVoiceProfile(req, res) {
  try {
    const userId = getUserId(req);

    const characterId = cleanString(
      req.body.characterId,
      'Character ID'
    );

    const character = await findOwnedRecord(
      'CHARACTERS',
      characterId,
      userId
    );

    if (!character) {
      return res.status(404).json({
        success: false,
        message: 'Character was not found.'
      });
    }

    const name = cleanString(
      req.body.name || `${character.fields.Name || 'Character'} Voice`,
      'Voice profile name',
      100
    );

    const provider = String(req.body.provider || 'piper').toLowerCase();

    if (provider !== 'piper') {
      throw new Error('Only the Piper voice provider is supported.');
    }

    const accent = normalizeAccent(req.body.accent);
    const gender = normalizeGender(req.body.gender);

    const voiceModel = cleanString(
      req.body.voiceModel || req.body.voiceId || 'default',
      'Voice model',
      150
    );

    const language = 'English';

    const age = req.body.age
      ? cleanString(String(req.body.age), 'Voice age', 40)
      : '';

    const emotion = String(req.body.emotion || 'Neutral')
      .trim()
      .slice(0, 50);

    const settings = normalizeSettings(
      req.body.settings || req.body.voiceSettings || {}
    );

    const now = new Date().toISOString();

    const record = await getTable('CHARACTER_VOICES').create({
      Name: name,
      UserId: userId,
      CharacterId: characterId,
      Provider: 'piper',
      VoiceModel: voiceModel,
      VoiceId: voiceModel,
      Accent: accent,
      Gender: gender,
      Age: age,
      Emotion: emotion,
      Language: language,
      VoiceSettings: JSON.stringify(settings),
      CreatedAt: now
    });

    await getTable('CHARACTERS').update(characterId, {
      VoiceId: record.id
    });

    return res.status(201).json({
      success: true,
      message: 'Voice profile created successfully.',
      profile: serializeVoice(record)
    });
  } catch (error) {
    return handleError(res, error);
  }
}

// ============================================
// GET CHARACTER VOICE PROFILES
// GET /api/voices/characters/:characterId/profiles
// ============================================

async function getCharacterVoiceProfiles(req, res) {
  try {
    const userId = getUserId(req);

    const characterId = cleanString(
      req.params.characterId,
      'Character ID'
    );

    const character = await findOwnedRecord(
      'CHARACTERS',
      characterId,
      userId
    );

    if (!character) {
      return res.status(404).json({
        success: false,
        message: 'Character was not found.'
      });
    }

    const records = await getProfilesForCharacter(
      characterId,
      userId
    );

    return res.json({
      success: true,
      profiles: records.map(serializeVoice)
    });
  } catch (error) {
    return handleError(res, error);
  }
}

// ============================================
// RESOLVE VOICE PROFILE
// ============================================

async function resolveVoiceProfile({
  userId,
  characterId,
  profileId
}) {
  if (profileId) {
    const selected = await findCharacterProfile(
      profileId,
      userId,
      characterId
    );

    if (!selected) {
      throw new Error('The selected voice profile was not found.');
    }

    return serializeVoice(selected);
  }

  const character = await findOwnedRecord(
    'CHARACTERS',
    characterId,
    userId
  );

  if (!character) {
    throw new Error('Character was not found.');
  }

  const defaultProfileId = character.fields.VoiceId;

  if (defaultProfileId) {
    const selected = await findCharacterProfile(
      defaultProfileId,
      userId,
      characterId
    );

    if (selected) {
      return serializeVoice(selected);
    }
  }

  const profiles = await getProfilesForCharacter(
    characterId,
    userId
  );

  if (profiles.length) {
    return serializeVoice(profiles[0]);
  }

  return {
    id: null,
    characterId,
    provider: 'piper',
    voiceModel: 'default',
    voiceId: 'default',
    accent: 'American',
    gender: 'Neutral',
    age: null,
    emotion: 'Neutral',
    language: 'English',
    settings: {
      speed: 1,
      pitch: 0,
      volume: 1
    }
  };
}

// ============================================
// CREATE GENERATION JOB
// ============================================

async function createVoiceGenerationJob({
  userId,
  projectId,
  sceneId,
  payload,
  name
}) {
  const now = new Date().toISOString();

  const record = await getTable('GENERATION_JOBS').create({
    Name: name || 'Voice generation',
    UserId: userId,
    ProjectId: projectId,
    ...(sceneId ? { SceneId: sceneId } : {}),
    JobType: 'voice',
    Provider: 'piper',
    Model: 'piper',
    Status: 'Queued',
    Progress: 0,
    WorkerAttempts: 0,
    InputPayload: JSON.stringify(payload),
    CreatedAt: now
  });

  return {
    id: record.id,
    status: record.fields.Status,
    jobType: record.fields.JobType,
    provider: record.fields.Provider,
    createdAt: record.fields.CreatedAt
  };
}

// ============================================
// GENERATE SINGLE SPEECH
// POST /api/voices/generate
// ============================================

async function generateVoice(req, res) {
  try {
    const userId = getUserId(req);

    const projectId = cleanString(
      req.body.projectId,
      'Project ID'
    );

    const characterId = cleanString(
      req.body.characterId,
      'Character ID'
    );

    const speechText = cleanString(
      req.body.text,
      'Speech text',
      MAX_TEXT_LENGTH
    );

    const project = await findOwnedRecord(
      'PROJECTS',
      projectId,
      userId
    );

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project was not found.'
      });
    }

    const character = await findOwnedRecord(
      'CHARACTERS',
      characterId,
      userId
    );

    if (!character) {
      return res.status(404).json({
        success: false,
        message: 'Character was not found.'
      });
    }

    if (String(character.fields.ProjectId || '') !== projectId) {
      throw new Error('The character does not belong to this project.');
    }

    const profile = await resolveVoiceProfile({
      userId,
      characterId,
      profileId: req.body.voiceProfileId
    });

    const payload = {
      text: speechText,
      projectId,
      characterId,
      characterName: character.fields.Name || 'Character',
      voiceProfileId: profile.id,
      voice: {
        provider: 'piper',
        voiceModel: profile.voiceModel,
        voiceId: profile.voiceId,
        accent: profile.accent,
        gender: profile.gender,
        age: profile.age,
        emotion: profile.emotion,
        language: 'English',
        settings: profile.settings
      }
    };

    const job = await createVoiceGenerationJob({
      userId,
      projectId,
      payload,
      name: `Speech - ${character.fields.Name || 'Character'}`
    });

    return res.status(202).json({
      success: true,
      message: 'Speech generation has been queued.',
      job
    });
  } catch (error) {
    return handleError(res, error);
  }
}

// ============================================
// GENERATE MULTI-CHARACTER DIALOGUE
// POST /api/voices/dialogue
// ============================================

async function generateDialogue(req, res) {
  try {
    const userId = getUserId(req);

    const projectId = cleanString(
      req.body.projectId,
      'Project ID'
    );

    const sceneId = req.body.sceneId
      ? cleanString(req.body.sceneId, 'Scene ID')
      : null;

    const lines = req.body.lines;

    if (!Array.isArray(lines) || !lines.length) {
      throw new Error('Dialogue must contain at least one line.');
    }

    if (lines.length > MAX_DIALOGUE_LINES) {
      throw new Error(
        `Dialogue cannot contain more than ${MAX_DIALOGUE_LINES} lines.`
      );
    }

    const project = await findOwnedRecord(
      'PROJECTS',
      projectId,
      userId
    );

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project was not found.'
      });
    }

    // A supplied scene must belong to this user and this project.
    if (sceneId) {
      const scene = await findOwnedRecord(
        'SCENES',
        sceneId,
        userId
      );

      if (!scene || String(scene.fields.ProjectId || '') !== projectId) {
        return res.status(404).json({
          success: false,
          message: 'Scene was not found in this project.'
        });
      }
    }

    const resolvedLines = [];
    let totalTextLength = 0;

    for (const [index, line] of lines.entries()) {
      if (!line || typeof line !== 'object' || Array.isArray(line)) {
        throw new Error(`Dialogue line ${index + 1} is invalid.`);
      }

      const characterId = cleanString(
        line.characterId,
        `Dialogue line ${index + 1} character ID`
      );

      const text = cleanString(
        line.text,
        `Dialogue line ${index + 1} text`,
        MAX_TEXT_LENGTH
      );

      totalTextLength += text.length;

      if (totalTextLength > MAX_TOTAL_TEXT_LENGTH) {
        throw new Error(
          'Total dialogue text cannot exceed 30000 characters.'
        );
      }

      const character = await findOwnedRecord(
        'CHARACTERS',
        characterId,
        userId
      );

      if (!character) {
        throw new Error(
          `Character on dialogue line ${index + 1} was not found.`
        );
      }

      if (String(character.fields.ProjectId || '') !== projectId) {
        throw new Error(
          `Character on dialogue line ${index + 1} does not belong to this project.`
        );
      }

      const profile = await resolveVoiceProfile({
        userId,
        characterId,
        profileId: line.voiceProfileId
      });

      resolvedLines.push({
        characterId,
        characterName: character.fields.Name || 'Character',
        text,
        emotion: line.emotion || profile.emotion || 'Neutral',
        voiceProfile: {
          id: profile.id,
          provider: 'piper',
          voiceModel: profile.voiceModel,
          voiceId: profile.voiceId,
          accent: profile.accent,
          gender: profile.gender,
          age: profile.age,
          emotion: line.emotion || profile.emotion || 'Neutral',
          language: 'English',
          settings: profile.settings
        }
      });
    }

    const payload = {
      projectId,
      sceneId,
      lines: resolvedLines
    };

    const job = await createVoiceGenerationJob({
      userId,
      projectId,
      sceneId,
      payload,
      name: 'Multi-character dialogue'
    });

    return res.status(202).json({
      success: true,
      message: 'Dialogue generation has been queued.',
      totalLines: resolvedLines.length,
      job
    });
  } catch (error) {
    return handleError(res, error);
  }
}

module.exports = {
  createVoiceProfile,
  getCharacterVoiceProfiles,
  generateVoice,
  generateDialogue
};
