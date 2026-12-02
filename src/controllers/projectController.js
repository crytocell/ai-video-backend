
const { getTable } = require('../config/database');

const PROJECT_TABLE = 'PROJECTS';

const allowedAspectRatios = ['16:9', '9:16', '1:1'];

function getUserId(req) {
  const userId = req.user?.id || req.user?.userId || req.user?.user_id;

  if (!userId) {
    const error = new Error('Authenticated user could not be identified.');
    error.statusCode = 401;
    throw error;
  }

  return userId;
}

function escapeFormula(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function formatProject(record) {
  const fields = record.fields || {};

  return {
    id: record.id,
    name: fields.Name || '',
    description: fields.Description || '',
    status: fields.Status || 'Draft',
    aspectRatio: fields.AspectRatio || '16:9',
    createdAt: fields.CreatedAt || null,
    updatedAt: fields.UpdatedAt || null
  };
}

function validateProjectInput(body, isUpdate = false) {
  const errors = [];
  const input = {};

  if (!isUpdate || body.Name !== undefined || body.name !== undefined) {
    const name = body.Name ?? body.name;

    if (typeof name !== 'string' || !name.trim()) {
      errors.push('Project name is required.');
    } else if (name.trim().length > 100) {
      errors.push('Project name cannot exceed 100 characters.');
    } else {
      input.Name = name.trim();
    }
  }

  if (body.Description !== undefined || body.description !== undefined) {
    const description = body.Description ?? body.description;

    if (typeof description !== 'string' || description.length > 2000) {
      errors.push('Description must be text and cannot exceed 2000 characters.');
    } else {
      input.Description = description.trim();
    }
  }

  if (body.AspectRatio !== undefined || body.aspectRatio !== undefined) {
    const aspectRatio = body.AspectRatio ?? body.aspectRatio;

    if (!allowedAspectRatios.includes(aspectRatio)) {
      errors.push('Aspect ratio must be 16:9, 9:16, or 1:1.');
    } else {
      input.AspectRatio = aspectRatio;
    }
  }

  if (errors.length) {
    const error = new Error(errors.join(' '));
    error.statusCode = 400;
    throw error;
  }

  return input;
}

// CREATE PROJECT
async function createProject(req, res, next) {
  try {
    const userId = getUserId(req);
    const input = validateProjectInput(req.body || {});

    const now = new Date().toISOString();

    const record = await getTable(PROJECT_TABLE).create({
      UserId: userId,
      Name: input.Name,
      Description: input.Description || '',
      Status: 'Draft',
      AspectRatio: input.AspectRatio || '16:9',
      CreatedAt: now,
      UpdatedAt: now
    });

    return res.status(201).json({
      success: true,
      message: 'Project created successfully.',
      project: formatProject(record)
    });
  } catch (error) {
    next(error);
  }
}

// GET ALL PROJECTS BELONGING TO THE LOGGED-IN USER
async function getProjects(req, res, next) {
  try {
    const userId = getUserId(req);
    const safeUserId = escapeFormula(userId);

    const records = await getTable(PROJECT_TABLE)
      .select({
        filterByFormula:
          `AND({UserId}='${safeUserId}', {Status}!='Archived')`,
        sort: [{ field: 'CreatedAt', direction: 'desc' }],
        maxRecords: 100
      })
      .all();

    return res.status(200).json({
      success: true,
      count: records.length,
      projects: records.map(formatProject)
    });
  } catch (error) {
    next(error);
  }
}

// GET ONE PROJECT
async function getProject(req, res, next) {
  try {
    const userId = getUserId(req);
    const { projectId } = req.params;

    if (!projectId) {
      return res.status(400).json({
        success: false,
        message: 'Project ID is required.'
      });
    }

    const record = await getTable(PROJECT_TABLE).find(projectId);

    if (
      record.fields.UserId !== userId ||
      record.fields.Status === 'Archived'
    ) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.'
      });
    }

    return res.status(200).json({
      success: true,
      project: formatProject(record)
    });
  } catch (error) {
    if (error.statusCode) return next(error);

    if (error.statusCode === 404 || error.status === 404) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.'
      });
    }

    next(error);
  }
}

// UPDATE PROJECT
async function updateProject(req, res, next) {
  try {
    const userId = getUserId(req);
    const { projectId } = req.params;
    const input = validateProjectInput(req.body || {}, true);

    if (!Object.keys(input).length) {
      return res.status(400).json({
        success: false,
        message: 'Provide at least one project field to update.'
      });
    }

    const table = getTable(PROJECT_TABLE);
    const existing = await table.find(projectId);

    if (
      existing.fields.UserId !== userId ||
      existing.fields.Status === 'Archived'
    ) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.'
      });
    }

    input.UpdatedAt = new Date().toISOString();

    const updated = await table.update(projectId, input);

    return res.status(200).json({
      success: true,
      message: 'Project updated successfully.',
      project: formatProject(updated)
    });
  } catch (error) {
    next(error);
  }
}

// ARCHIVE PROJECT
async function deleteProject(req, res, next) {
  try {
    const userId = getUserId(req);
    const { projectId } = req.params;

    const table = getTable(PROJECT_TABLE);
    const existing = await table.find(projectId);

    if (
      existing.fields.UserId !== userId ||
      existing.fields.Status === 'Archived'
    ) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.'
      });
    }

    await table.update(projectId, {
      Status: 'Archived',
      UpdatedAt: new Date().toISOString()
    });

    return res.status(200).json({
      success: true,
      message: 'Project archived successfully.'
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  createProject,
  getProjects,
  getProject,
  updateProject,
  deleteProject
};
