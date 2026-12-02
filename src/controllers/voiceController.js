
'use strict';

const { getTable } = require('../config/database');

const CHARACTERS_TABLE = 'CHARACTERS';
const VOICES_TABLE = 'CHARACTER_VOICES';
const JOBS_TABLE = 'GENERATION_JOBS';
const PROJECTS_TABLE = 'PROJECTS';

const ALLOWED_ACCENTS = [
  'American',
  'British',
  'Nigerian',
  'Neutral'
];

const ALLOWED_GENDERS = [
  'Male',
  'Female',
  'Neutral'
];

const ALLOWED_EMOTIONS = [
  'Neutral',
  'Happy',
  'Sad',
  'Angry',
  'Excited',
  'Calm',
  'Fearful',
  'Whispering',
  'Serious',
  'Romantic'
];

const ALLOWED_AGES = [
  'Child',
  'Teenager',
  'Young Adult',
  'Adult',
  'Middle Aged',
  'Elderly'
];

function escapeFormulaValue(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function getField(record, name) {
  return record?.fields?.[name] ?? null;
}

function serializeVoice(record) {
  return {
    id: record.id,
    name: getField(record, 'Name'),
    userId: getField(record, 'UserId'),
    characterId: getField(record, 'CharacterId'),
    provider: getField(record, 'Provider'),
    voiceModel: getField(record, 'VoiceModel'),
    voiceId: getField(record, 'VoiceId'),
    accent: getField(record, 'Accent'),
    gender: getField(record, 'Gender'),
    age: getField(record, 'Age'),
    emotion: getField(record, 'Emotion'),
    language: getField(record, 'Language'),
    settings: getField(record, 'VoiceSettings'),
    createdAt: getField(record, 'CreatedAt')
  };
}

async function findUserCharacter(characterId, userId) {
  const formula =
    `AND(RECORD_ID()='${escapeFormulaValue(characterId)}', ` +
    `{UserId}='${escapeFormulaValue(userId)}')`;

  const records = await getTable(CHARACTERS_TABLE)
    .select({
      filterByFormula: formula,
      maxRecords: 1
    })
    .firstPage();

  return records[0] || null;
}

async function findUserProject(projectId, userId) {
  const formula =
    `AND(RECORD_ID()='${escapeFormulaValue(projectId)}', ` +
    `{UserId}='${escapeFormulaValue(userId)}')`;

  const records = await getTable(PROJECTS_TABLE)
    .select({
      filterByFormula: formula,
      maxRecords: 1
    })
    .firstPage();

  return records[0] || null;
}

// Create or save a voice profile for a character.
async function createVoiceProfile(req, res, next) {
  try {
    const {
      characterId,
      name,
      voiceId,
      voiceModel,
      provider,
      accent,
      gender,
      age,
      emotion,
      language,
      speed,
      pitch,
      volume
    } = req.body || {};

    if (!characterId || !name || !voiceId) {
      return res.status(400).json({
        success: false,
        message: 'Character ID, profile name, and voice ID are required.'
      });
    }

    const character = await findUserCharacter(
      characterId,
      req.user.id
    );

    if (!character) {
      return res.status(404).json({
        success: false,
        message: 'Character not found.'
      });
    }

    const selectedAccent = accent || 'Neutral';
    const selectedGender = gender || 'Neutral';
    const selectedAge = age || 'Adult';
    const selectedEmotion = emotion || 'Neutral';

    if (!ALLOWED_ACCENTS.includes(selectedAccent)) {
      return res.status(400).json({
        success: false,
        message: 'Unsupported accent.'
      });
    }

    if (!ALLOWED_GENDERS.includes(selectedGender)) {
      return res.status(400).json({
        success: false,
        message: 'Unsupported voice gender.'
      });
    }

    if (!ALLOWED_AGES.includes(selectedAge)) {
      return res.status(400).json({
        success: false,
        message: 'Unsupported voice age category.'
      });
    }

    if (!ALLOWED_EMOTIONS.includes(selectedEmotion)) {
      return res.status(400).json({
        success: false,
        message: 'Unsupported voice emotion.'
      });
    }

    const voiceSpeed = speed === undefined ? 1 : Number(speed);
    const voicePitch = pitch === undefined ? 0 : Number(pitch);
    const voiceVolume = volume === undefined ? 1 : Number(volume);

    if (
      !Number.isFinite(voiceSpeed) ||
      voiceSpeed < 0.5 ||
      voiceSpeed > 2
    ) {
      return res.status(400).json({
        success: false,
        message: 'Voice speed must be between 0.5 and 2.'
      });
    }

    if (
      !Number.isFinite(voicePitch) ||
      voicePitch < -12 ||
      voicePitch > 12
    ) {
      return res.status(400).json({
        success: false,
        message: 'Voice pitch must be between -12 and 12.'
      });
    }

    if (
      !Number.isFinite(voiceVolume) ||
      voiceVolume < 0 ||
      voiceVolume > 1
    ) {
      return res.status(400).json({
        success: false,
        message: 'Voice volume must be between 0 and 1.'
      });
    }

    const createdAt = new Date().toISOString();

    const voiceFields = {
      Name: String(name).trim(),
      UserId: req.user.id,
      CharacterId: character.id,
      Provider: provider || 'piper',
      VoiceModel: voiceModel || 'default',
      VoiceId: String(voiceId).trim(),
      Accent: selectedAccent,
      Gender: selectedGender,
      Age: selectedAge,
      Emotion: selectedEmotion,
      Language: language || 'English',
      VoiceSettings: JSON.stringify({
        speed: voiceSpeed,
        pitch: voicePitch,
        volume: voiceVolume
      }),
      CreatedAt: createdAt
    };

    const voice = await getTable(VOICES_TABLE).create(
      voiceFields
    );

    // Keep the selected voice linked to the character.
    await getTable(CHARACTERS_TABLE).update(character.id, {
      VoiceId: voice.id
    });

    return res.status(201).json({
      success: true,
      message: 'Character voice profile created.',
      data: serializeVoice(voice)
    });
  } catch (error) {
    next(error);
  }
}

// List saved voice profiles for a character.
async function getCharacterVoices(req, res, next) {
  try {
    const character = await findUserCharacter(
      req.params.characterId,
      req.user.id
    );

    if (!character) {
      return res.status(404).json({
        success: false,
        message: 'Character not found.'
      });
    }

    const formula =
      `AND({UserId}='${escapeFormulaValue(req.user.id)}', ` +
      `{CharacterId}='${escapeFormulaValue(character.id)}')`;

    const records = await getTable(VOICES_TABLE)
      .select({
        filterByFormula: formula,
        sort: [{ field: 'CreatedAt', direction: 'desc' }],
        maxRecords: 100
      })
      .all();

    return res.json({
      success: true,
      count: records.length,
      data: records.map(serializeVoice)
    });
  } catch (error) {
    next(error);
  }
}

// Queue a single voice-generation task.
async function generateVoice(req, res, next) {
  try {
    const {
      projectId,
      characterId,
      text,
      voiceProfileId,
      emotion
    } = req.body || {};

    if (!projectId || !characterId || !text) {
      return res.status(400).json({
        success: false,
        message: 'Project ID, character ID, and text are required.'
      });
    }

    if (
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > 5000
    ) {
      return res.status(400).json({
        success: false,
        message: 'Text must contain between 1 and 5000 characters.'
      });
    }

    const project = await findUserProject(
      projectId,
      req.user.id
    );

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.'
      });
    }

    const character = await findUserCharacter(
      characterId,
      req.user.id
    );

    if (
      !character ||
      getField(character, 'ProjectId') !== projectId
    ) {
      return res.status(404).json({
        success: false,
        message: 'Character not found in this project.'
      });
    }

    let voiceProfile = null;

    if (voiceProfileId) {
      const formula =
        `AND(RECORD_ID()='${escapeFormulaValue(voiceProfileId)}', ` +
        `{UserId}='${escapeFormulaValue(req.user.id)}', ` +
        `{CharacterId}='${escapeFormulaValue(characterId)}')`;

      const records = await getTable(VOICES_TABLE)
        .select({
          filterByFormula: formula,
          maxRecords: 1
        })
        .firstPage();

      voiceProfile = records[0] || null;

      if (!voiceProfile) {
        return res.status(404).json({
          success: false,
          message: 'Voice profile not found.'
        });
      }
    }

    const selectedEmotion =
      emotion ||
      getField(voiceProfile, 'Emotion') ||
      'Neutral';

    if (!ALLOWED_EMOTIONS.includes(selectedEmotion)) {
      return res.status(400).json({
        success: false,
        message: 'Unsupported voice emotion.'
      });
    }

    const inputPayload = {
      text: text.trim(),
      projectId,
      characterId,
      voiceProfileId: voiceProfile?.id || null,
      voice: voiceProfile
        ? {
            voiceId: getField(voiceProfile, 'VoiceId'),
            provider: getField(voiceProfile, 'Provider'),
            voiceModel: getField(voiceProfile, 'VoiceModel'),
            accent: getField(voiceProfile, 'Accent'),
            gender: getField(voiceProfile, 'Gender'),
            age: getField(voiceProfile, 'Age'),
            emotion: selectedEmotion,
            language: getField(voiceProfile, 'Language'),
            settings: getField(voiceProfile, 'VoiceSettings')
          }
        : {
            voiceId: 'default',
            provider: 'piper',
            accent: 'Neutral',
            emotion: selectedEmotion
          }
    };

    const job = await getTable(JOBS_TABLE).create({
      Name: `Voice generation - ${character.id}`,
      UserId: req.user.id,
      ProjectId: project.id,
      JobType: 'voice',
      Provider: inputPayload.voice.provider,
      Model: inputPayload.voice.voiceModel || 'default',
      Status: 'Queued',
      Progress: 0,
      WorkerAttempts: 0,
      InputPayload: JSON.stringify(inputPayload),
      CreatedAt: new Date().toISOString()
    });

    return res.status(202).json({
      success: true,
      message: 'Voice generation added to the queue.',
      data: {
        jobId: job.id,
        status: 'Queued'
      }
    });
  } catch (error) {
    next(error);
  }
}

// Queue dialogue spoken by multiple characters.
async function generateDialogue(req, res, next) {
  try {
    const {
      projectId,
      sceneId,
      lines
    } = req.body || {};

    if (
      !projectId ||
      !Array.isArray(lines) ||
      lines.length < 1 ||
      lines.length > 30
    ) {
      return res.status(400).json({
        success: false,
        message: 'Project ID and between 1 and 30 dialogue lines are required.'
      });
    }

    const project = await findUserProject(
      projectId,
      req.user.id
    );

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.'
      });
    }

    const preparedLines = [];

    for (const line of lines) {
      if (
        !line ||
        typeof line.text !== 'string' ||
        !line.text.trim() ||
        !line.characterId
      ) {
        return res.status(400).json({
          success: false,
          message: 'Every dialogue line needs a character ID and text.'
        });
      }

      const character = await findUserCharacter(
        line.characterId,
        req.user.id
      );

      if (
        !character ||
        getField(character, 'ProjectId') !== projectId
      ) {
        return res.status(400).json({
          success: false,
          message: 'A dialogue character does not belong to this project.'
        });
      }

      let profile = null;

      const profileId = line.voiceProfileId;

      if (profileId) {
        const formula =
          `AND(RECORD_ID()='${escapeFormulaValue(profileId)}', ` +
          `{UserId}='${escapeFormulaValue(req.user.id)}', ` +
          `{CharacterId}='${escapeFormulaValue(character.id)}')`;

        const records = await getTable(VOICES_TABLE)
          .select({
            filterByFormula: formula,
            maxRecords: 1
          })
          .firstPage();

        profile = records[0] || null;

        if (!profile) {
          return res.status(400).json({
            success: false,
            message: 'A selected character voice profile was not found.'
          });
        }
      }

      const selectedEmotion =
        line.emotion ||
        getField(profile, 'Emotion') ||
        'Neutral';

      if (!ALLOWED_EMOTIONS.includes(selectedEmotion)) {
        return res.status(400).json({
          success: false,
          message: 'A dialogue line contains an unsupported emotion.'
        });
      }

      preparedLines.push({
        characterId: character.id,
        characterName: getField(character, 'Name'),
        text: line.text.trim(),
        emotion: selectedEmotion,
        voiceProfile: profile
          ? {
              id: profile.id,
              voiceId: getField(profile, 'VoiceId'),
              provider: getField(profile, 'Provider'),
              voiceModel: getField(profile, 'VoiceModel'),
              accent: getField(profile, 'Accent'),
              gender: getField(profile, 'Gender'),
              age: getField(profile, 'Age'),
              language: getField(profile, 'Language'),
              settings: getField(profile, 'VoiceSettings')
            }
          : null
      });
    }

    const inputPayload = {
      projectId,
      sceneId: sceneId || null,
      lines: preparedLines
    };

    const jobFields = {
      Name: 'Multi-character dialogue generation',
      UserId: req.user.id,
      ProjectId: project.id,
      JobType: 'voice',
      Provider: 'piper',
      Model: 'default',
      Status: 'Queued',
      Progress: 0,
      WorkerAttempts: 0,
      InputPayload: JSON.stringify(inputPayload),
      CreatedAt: new Date().toISOString()
    };

    if (sceneId) {
      jobFields.SceneId = sceneId;
    }

    const job = await getTable(JOBS_TABLE).create(jobFields);

    return res.status(202).json({
      success: true,
      message: 'Dialogue generation added to the queue.',
      data: {
        jobId: job.id,
        status: 'Queued',
        lineCount: preparedLines.length
      }
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  createVoiceProfile,
  getCharacterVoices,
  generateVoice,
  generateDialogue
};
