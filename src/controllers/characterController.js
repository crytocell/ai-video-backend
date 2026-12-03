
'use strict';

const { getTable } = require('../config/database');

const CHARACTERS_TABLE = 'CHARACTERS';
const PROJECTS_TABLE = 'PROJECTS';

const MAX_NAME_LENGTH = 80;
const MAX_APPEARANCE_LENGTH = 2000;

// ============================================
// HELPERS
// ============================================

function getUserId(req) {
  return req.user?.id || null;
}

function sendError(res, status, message) {
  return res.status(status).json({
    success: false,
    message
  });
}

function formatCharacter(record) {
  const fields = record.fields || {};

  return {
    id: record.id,
    userId: fields.UserId,
    projectId: fields.ProjectId,
    name: fields.Name || '',
    appearance: fields.Appearance || '',
    gender: fields.Gender || '',
    referenceImageKey: fields.ReferenceImageKey || null,
    voiceId: fields.VoiceId || null,
    createdAt: fields.CreatedAt || null
  };
}

function escapeFormulaString(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

async function findOwnedProject(projectId, userId) {
  if (!projectId || !userId) {
    return null;
  }

  const project = await getTable(PROJECTS_TABLE).find(projectId);

  if (
    String(project.fields.UserId) !== String(userId) ||
    String(project.fields.Status || 'Active').toLowerCase() !== 'active'
  ) {
    return null;
  }

  return project;
}

async function findOwnedCharacter(characterId, userId) {
  if (!characterId || !userId) {
    return null;
  }

  const character = await getTable(CHARACTERS_TABLE).find(characterId);

  if (String(character.fields.UserId) !== String(userId)) {
    return null;
  }

  return character;
}

// ============================================
// CREATE CHARACTER
// POST /api/characters
// ============================================

async function createCharacter(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const {
      projectId,
      name,
      appearance = '',
      gender = ''
    } = req.body || {};

    if (!projectId) {
      return sendError(res, 400, 'Project ID is required.');
    }

    if (
      typeof name !== 'string' ||
      name.trim().length < 2 ||
      name.trim().length > MAX_NAME_LENGTH
    ) {
      return sendError(
        res,
        400,
        'Character name must be between 2 and 80 characters.'
      );
    }

    if (
      typeof appearance !== 'string' ||
      appearance.length > MAX_APPEARANCE_LENGTH
    ) {
      return sendError(
        res,
        400,
        'Character appearance must not exceed 2000 characters.'
      );
    }

    const allowedGenders = [
      '',
      'Male',
      'Female',
      'Other'
    ];

    if (!allowedGenders.includes(gender)) {
      return sendError(res, 400, 'Invalid character gender.');
    }

    const project = await findOwnedProject(projectId, userId);

    if (!project) {
      return sendError(res, 404, 'Project not found.');
    }

    const records = await getTable(CHARACTERS_TABLE).create([
      {
        fields: {
          Name: name.trim(),
          UserId: String(userId),
          ProjectId: String(projectId),
          Appearance: appearance.trim(),
          Gender: gender,
          CreatedAt: new Date().toISOString()
        }
      }
    ]);

    return res.status(201).json({
      success: true,
      message: 'Character created successfully.',
      character: formatCharacter(records[0])
    });

  } catch (error) {
    console.error('Create character error:', error);

    return sendError(
      res,
      500,
      'Unable to create character right now.'
    );
  }
}

// ============================================
// GET PROJECT CHARACTERS
// GET /api/characters/project/:projectId
// ============================================

async function getProjectCharacters(req, res) {
  try {
    const userId = getUserId(req);
    const { projectId } = req.params;

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const project = await findOwnedProject(projectId, userId);

    if (!project) {
      return sendError(res, 404, 'Project not found.');
    }

    const formula =
      `AND({UserId}='${escapeFormulaString(userId)}',` +
      `{ProjectId}='${escapeFormulaString(projectId)}')`;

    const records = await getTable(CHARACTERS_TABLE)
      .select({
        filterByFormula: formula,
        sort: [
          {
            field: 'CreatedAt',
            direction: 'asc'
          }
        ],
        pageSize: 100
      })
      .all();

    return res.status(200).json({
      success: true,
      count: records.length,
      characters: records.map(formatCharacter)
    });

  } catch (error) {
    console.error('Get project characters error:', error);

    return sendError(
      res,
      500,
      'Unable to retrieve characters right now.'
    );
  }
}

// ============================================
// GET ONE CHARACTER
// GET /api/characters/:characterId
// ============================================

async function getCharacter(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const character = await findOwnedCharacter(
      req.params.characterId,
      userId
    );

    if (!character) {
      return sendError(res, 404, 'Character not found.');
    }

    return res.status(200).json({
      success: true,
      character: formatCharacter(character)
    });

  } catch (error) {
    console.error('Get character error:', error);

    if (error.statusCode === 404) {
      return sendError(res, 404, 'Character not found.');
    }

    return sendError(
      res,
      500,
      'Unable to retrieve character right now.'
    );
  }
}

// ============================================
// UPDATE CHARACTER
// PUT /api/characters/:characterId
// ============================================

async function updateCharacter(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const character = await findOwnedCharacter(
      req.params.characterId,
      userId
    );

    if (!character) {
      return sendError(res, 404, 'Character not found.');
    }

    const {
      name,
      appearance,
      gender
    } = req.body || {};

    const updates = {};

    if (name !== undefined) {
      if (
        typeof name !== 'string' ||
        name.trim().length < 2 ||
        name.trim().length > MAX_NAME_LENGTH
      ) {
        return sendError(
          res,
          400,
          'Character name must be between 2 and 80 characters.'
        );
      }

      updates.Name = name.trim();
    }

    if (appearance !== undefined) {
      if (
        typeof appearance !== 'string' ||
        appearance.length > MAX_APPEARANCE_LENGTH
      ) {
        return sendError(
          res,
          400,
          'Appearance must not exceed 2000 characters.'
        );
      }

      updates.Appearance = appearance.trim();
    }

    if (gender !== undefined) {
      if (!['', 'Male', 'Female', 'Other'].includes(gender)) {
        return sendError(res, 400, 'Invalid character gender.');
      }

      updates.Gender = gender;
    }

    if (Object.keys(updates).length === 0) {
      return sendError(
        res,
        400,
        'Provide at least one field to update.'
      );
    }

    const records = await getTable(CHARACTERS_TABLE).update([
      {
        id: character.id,
        fields: updates
      }
    ]);

    return res.status(200).json({
      success: true,
      message: 'Character updated successfully.',
      character: formatCharacter(records[0])
    });

  } catch (error) {
    console.error('Update character error:', error);

    return sendError(
      res,
      500,
      'Unable to update character right now.'
    );
  }
}

// ============================================
// DELETE CHARACTER
// DELETE /api/characters/:characterId
// ============================================

async function deleteCharacter(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const character = await findOwnedCharacter(
      req.params.characterId,
      userId
    );

    if (!character) {
      return sendError(res, 404, 'Character not found.');
    }

    await getTable(CHARACTERS_TABLE).destroy([
      character.id
    ]);

    return res.status(200).json({
      success: true,
      message: 'Character deleted successfully.'
    });

  } catch (error) {
    console.error('Delete character error:', error);

    return sendError(
      res,
      500,
      'Unable to delete character right now.'
    );
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  createCharacter,
  getProjectCharacters,
  getCharacter,
  updateCharacter,
  deleteCharacter
};
