
'use strict';

const { getTable } = require('../config/database');

const CHARACTERS_TABLE = 'CHARACTERS';
const PROJECTS_TABLE = 'PROJECTS';

const MAX_NAME_LENGTH = 80;
const MAX_APPEARANCE_LENGTH = 2000;

const ALLOWED_GENDERS = ['', 'Male', 'Female', 'Other'];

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

function isNotFound(error) {
  return error?.statusCode === 404 ||
    error?.status === 404;
}

function formatCharacter(record) {
  const fields = record.fields || {};

  return {
    id: record.id,
    userId: fields.UserId,
    projectId: fields.ProjectId,
    name: fields.CharacterName || '',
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

// ============================================
// DIAGNOSTICS
// ============================================

function getAirtableErrorDetails(error, stage) {
  const airtableError = error?.error;

  return {
    stage,
    message: error?.message || 'Unknown error',
    statusCode: error?.statusCode || error?.status || null,
    airtableType:
      typeof airtableError === 'object'
        ? airtableError?.type || null
        : null,
    airtableMessage:
      typeof airtableError === 'object'
        ? airtableError?.message || null
        : typeof airtableError === 'string'
          ? airtableError
          : null
  };
}

// ============================================
// OWNERSHIP CHECKS
// ============================================

async function findOwnedProject(projectId, userId) {
  if (!projectId || !userId) return null;

  const records = await getTable(PROJECTS_TABLE)
    .select({
      maxRecords: 100
    })
    .firstPage();

  const project = records.find(record =>
    record.id === String(projectId)
  );

  if (!project) return null;

  if (
    String(project.fields.UserId) !== String(userId) ||
    String(project.fields.Status || 'Active').toLowerCase() !== 'active'
  ) {
    return null;
  }

  return project;
}

  let project;

  try {
    project = await getTable(PROJECTS_TABLE).find(projectId);
  } catch (error) {
    if (isNotFound(error)) {
      return null;
    }

    throw error;
  }

  if (!project) {
    return null;
  }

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

  let character;

  try {
    character = await getTable(CHARACTERS_TABLE).find(characterId);
  } catch (error) {
    if (isNotFound(error)) {
      return null;
    }

    throw error;
  }

  if (String(character.fields.UserId) !== String(userId)) {
    return null;
  }

  return character;
}

// ============================================
// CREATE CHARACTER
// ============================================

async function createCharacter(req, res) {
  let stage = 'starting';

  try {
    stage = 'authentication';

    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    stage = 'input_validation';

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
        `Character name must be between 2 and ${MAX_NAME_LENGTH} characters.`
      );
    }

    if (
      typeof appearance !== 'string' ||
      appearance.length > MAX_APPEARANCE_LENGTH
    ) {
      return sendError(
        res,
        400,
        `Appearance must be a string of no more than ${MAX_APPEARANCE_LENGTH} characters.`
      );
    }

    if (
      typeof gender !== 'string' ||
      !ALLOWED_GENDERS.includes(gender)
    ) {
      return sendError(
        res,
        400,
        'Gender must be Male, Female, Other, or empty.'
      );
    }

    stage = 'project_lookup';

    const project = await findOwnedProject(projectId, userId);

    if (!project) {
      return sendError(
        res,
        404,
        'Project not found or unavailable.'
      );
    }

    stage = 'character_table_access';

    const charactersTable = getTable(CHARACTERS_TABLE);

    stage = 'character_creation';

    const record = await charactersTable.create({
      CharacterName: name.trim(),
      UserId: String(userId),
      ProjectId: String(projectId),
      Appearance: appearance.trim(),
      Gender: gender,
      CreatedAt: new Date().toISOString()
    });

    stage = 'format_response';

    return res.status(201).json({
      success: true,
      message: 'Character created successfully.',
      character: formatCharacter(record)
    });

  } catch (error) {
    const details = getAirtableErrorDetails(error, stage);

    console.error(
      '[Character] Create diagnostic:',
      details,
      error?.stack || ''
    );

    return res.status(500).json({
      success: false,
      message: 'Character creation failed.',
      debug: details
    });
  }
}

// ============================================
// GET CHARACTERS FOR A PROJECT
// ============================================

async function getProjectCharacters(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const { projectId } = req.params;

    if (!projectId) {
      return sendError(res, 400, 'Project ID is required.');
    }

    const project = await findOwnedProject(projectId, userId);

    if (!project) {
      return sendError(
        res,
        404,
        'Project not found or unavailable.'
      );
    }

    const safeUserId = escapeFormulaString(userId);
    const safeProjectId = escapeFormulaString(projectId);

    const records = await getTable(CHARACTERS_TABLE)
      .select({
        filterByFormula:
          `AND({UserId}='${safeUserId}',{ProjectId}='${safeProjectId}')`,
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
    console.error('[Character] List failed:', error);

    return sendError(
      res,
      500,
      'Unable to retrieve project characters right now.'
    );
  }
}

// ============================================
// GET ONE CHARACTER
// ============================================

async function getCharacter(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const { characterId } = req.params;

    const character = await findOwnedCharacter(
      characterId,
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
    console.error('[Character] Get failed:', error);

    return sendError(
      res,
      500,
      'Unable to retrieve character right now.'
    );
  }
}

// ============================================
// UPDATE CHARACTER
// ============================================

async function updateCharacter(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const { characterId } = req.params;

    const character = await findOwnedCharacter(
      characterId,
      userId
    );

    if (!character) {
      return sendError(res, 404, 'Character not found.');
    }

    const body = req.body || {};
    const updates = {};

    if (Object.prototype.hasOwnProperty.call(body, 'name')) {
      if (
        typeof body.name !== 'string' ||
        body.name.trim().length < 2 ||
        body.name.trim().length > MAX_NAME_LENGTH
      ) {
        return sendError(
          res,
          400,
          `Character name must be between 2 and ${MAX_NAME_LENGTH} characters.`
        );
      }

      updates.CharacterName = body.name.trim();
    }

    if (Object.prototype.hasOwnProperty.call(body, 'appearance')) {
      if (
        typeof body.appearance !== 'string' ||
        body.appearance.length > MAX_APPEARANCE_LENGTH
      ) {
        return sendError(
          res,
          400,
          `Appearance must be a string of no more than ${MAX_APPEARANCE_LENGTH} characters.`
        );
      }

      updates.Appearance = body.appearance.trim();
    }

    if (Object.prototype.hasOwnProperty.call(body, 'gender')) {
      if (
        typeof body.gender !== 'string' ||
        !ALLOWED_GENDERS.includes(body.gender)
      ) {
        return sendError(
          res,
          400,
          'Gender must be Male, Female, Other, or empty.'
        );
      }

      updates.Gender = body.gender;
    }

    if (Object.keys(updates).length === 0) {
      return sendError(
        res,
        400,
        'No valid character fields were provided for update.'
      );
    }

    const updatedRecord = await getTable(CHARACTERS_TABLE)
      .update(characterId, updates);

    return res.status(200).json({
      success: true,
      message: 'Character updated successfully.',
      character: formatCharacter(updatedRecord)
    });

  } catch (error) {
    console.error('[Character] Update failed:', error);

    return sendError(
      res,
      500,
      'Unable to update character right now.'
    );
  }
}

// ============================================
// DELETE CHARACTER
// ============================================

async function deleteCharacter(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const { characterId } = req.params;

    const character = await findOwnedCharacter(
      characterId,
      userId
    );

    if (!character) {
      return sendError(res, 404, 'Character not found.');
    }

    await getTable(CHARACTERS_TABLE).destroy(characterId);

    return res.status(200).json({
      success: true,
      message: 'Character deleted successfully.'
    });

  } catch (error) {
    console.error('[Character] Delete failed:', error);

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
