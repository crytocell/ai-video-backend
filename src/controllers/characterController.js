
const { getTable } = require('../config/database');

const CHARACTER_TABLE = 'CHARACTERS';
const PROJECT_TABLE = 'PROJECTS';

function getUserId(req) {
  const userId = req.user?.id || req.user?.userId || req.user?.user_id;

  if (!userId) {
    const error = new Error('Authenticated user could not be identified.');
    error.statusCode = 401;
    throw error;
  }

  return userId;
}

function formatCharacter(record) {
  const fields = record.fields || {};

  return {
    id: record.id,
    projectId: fields.ProjectId || null,
    name: fields.Name || '',
    description: fields.Description || '',
    appearance: fields.Appearance || '',
    voiceId: fields.VoiceId || null,
    referenceImageKey: fields.ReferenceImageKey || null,
    createdAt: fields.CreatedAt || null
  };
}

function validateCharacterInput(body, isUpdate = false) {
  const errors = [];
  const input = {};

  const fields = [
    ['Name', 'name', 100],
    ['Description', 'description', 2000],
    ['Appearance', 'appearance', 3000]
  ];

  for (const [field, alias, maxLength] of fields) {
    const supplied = body[field] !== undefined || body[alias] !== undefined;

    if (!supplied && isUpdate) continue;

    const value = body[field] ?? body[alias];

    if (field === 'Name' && (typeof value !== 'string' || !value.trim())) {
      errors.push('Character name is required.');
      continue;
    }

    if (value !== undefined && typeof value !== 'string') {
      errors.push(`${field} must be text.`);
      continue;
    }

    if (typeof value === 'string' && value.length > maxLength) {
      errors.push(`${field} cannot exceed ${maxLength} characters.`);
      continue;
    }

    if (value !== undefined) {
      input[field] = value.trim();
    }
  }

  if (body.VoiceId !== undefined || body.voiceId !== undefined) {
    const voiceId = body.VoiceId ?? body.voiceId;

    if (voiceId !== null && typeof voiceId !== 'string') {
      errors.push('Voice ID must be text or null.');
    } else {
      input.VoiceId = voiceId;
    }
  }

  if (errors.length) {
    const error = new Error(errors.join(' '));
    error.statusCode = 400;
    throw error;
  }

  return input;
}

async function verifyProjectOwnership(projectId, userId) {
  if (!projectId) {
    const error = new Error('Project ID is required.');
    error.statusCode = 400;
    throw error;
  }

  const project = await getTable(PROJECT_TABLE).find(projectId);

  if (
    project.fields.UserId !== userId ||
    project.fields.Status === 'Archived'
  ) {
    const error = new Error('Project not found.');
    error.statusCode = 404;
    throw error;
  }

  return project;
}

// CREATE CHARACTER
async function createCharacter(req, res, next) {
  try {
    const userId = getUserId(req);
    const input = validateCharacterInput(req.body || {});

    const projectId = req.body.projectId || req.body.ProjectId;

    await verifyProjectOwnership(projectId, userId);

    const record = await getTable(CHARACTER_TABLE).create({
      UserId: userId,
      ProjectId: projectId,
      Name: input.Name,
      Description: input.Description || '',
      Appearance: input.Appearance || '',
      VoiceId: input.VoiceId || '',
      ReferenceImageKey: '',
      CreatedAt: new Date().toISOString()
    });

    return res.status(201).json({
      success: true,
      message: 'Character created successfully.',
      character: formatCharacter(record)
    });
  } catch (error) {
    next(error);
  }
}

// GET CHARACTERS FOR A PROJECT
async function getCharacters(req, res, next) {
  try {
    const userId = getUserId(req);
    const projectId = req.params.projectId;

    await verifyProjectOwnership(projectId, userId);

    const records = await getTable(CHARACTER_TABLE)
      .select({
        filterByFormula:
          `AND({UserId}='${userId}', {ProjectId}='${projectId}')`,
        sort: [{ field: 'CreatedAt', direction: 'asc' }],
        maxRecords: 100
      })
      .all();

    return res.status(200).json({
      success: true,
      count: records.length,
      characters: records.map(formatCharacter)
    });
  } catch (error) {
    next(error);
  }
}

// GET ONE CHARACTER
async function getCharacter(req, res, next) {
  try {
    const userId = getUserId(req);
    const { characterId } = req.params;

    const record = await getTable(CHARACTER_TABLE).find(characterId);

    if (record.fields.UserId !== userId) {
      return res.status(404).json({
        success: false,
        message: 'Character not found.'
      });
    }

    return res.status(200).json({
      success: true,
      character: formatCharacter(record)
    });
  } catch (error) {
    next(error);
  }
}

// UPDATE CHARACTER
async function updateCharacter(req, res, next) {
  try {
    const userId = getUserId(req);
    const { characterId } = req.params;

    const table = getTable(CHARACTER_TABLE);
    const existing = await table.find(characterId);

    if (existing.fields.UserId !== userId) {
      return res.status(404).json({
        success: false,
        message: 'Character not found.'
      });
    }

    const input = validateCharacterInput(req.body || {}, true);

    if (!Object.keys(input).length) {
      return res.status(400).json({
        success: false,
        message: 'Provide at least one character field to update.'
      });
    }

    const updated = await table.update(characterId, input);

    return res.status(200).json({
      success: true,
      message: 'Character updated successfully.',
      character: formatCharacter(updated)
    });
  } catch (error) {
    next(error);
  }
}

// DELETE CHARACTER
async function deleteCharacter(req, res, next) {
  try {
    const userId = getUserId(req);
    const { characterId } = req.params;

    const table = getTable(CHARACTER_TABLE);
    const existing = await table.find(characterId);

    if (existing.fields.UserId !== userId) {
      return res.status(404).json({
        success: false,
        message: 'Character not found.'
      });
    }

    await table.destroy(characterId);

    return res.status(200).json({
      success: true,
      message: 'Character deleted successfully.'
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  createCharacter,
  getCharacters,
  getCharacter,
  updateCharacter,
  deleteCharacter
};
