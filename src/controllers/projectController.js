
'use strict';

const { getTable } = require('../config/database');

const PROJECTS_TABLE = 'PROJECTS';

const MAX_NAME_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 2000;

const ALLOWED_ASPECT_RATIOS = [
  '16:9',
  '9:16',
  '1:1'
];

// ============================================
// HELPERS
// ============================================

function getUserId(req) {
  return req.user?.id ||
    req.user?.userId ||
    req.user?.user_id ||
    null;
}

function sendError(res, status, message) {
  return res.status(status).json({
    success: false,
    message
  });
}

function escapeFormulaString(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function formatProject(record) {
  const fields = record.fields || {};

  return {
    id: record.id,
    userId: fields.UserId,
    name: fields.ProjectName || '',
    description: fields.Description || '',
    status: fields.Status || 'Active',
    aspectRatio: fields.AspectRatio || '16:9',
    createdAt: fields.CreatedAt || null,
    updatedAt: fields.UpdatedAt || null
  };
}

// ============================================
// FIND OWNED PROJECT
// Uses SELECT instead of Airtable find()
// ============================================

async function findOwnedProject(projectId, userId) {
  if (!projectId || !userId) {
    return null;
  }

  const safeUserId = escapeFormulaString(userId);

  const records = await getTable(PROJECTS_TABLE)
    .select({
      filterByFormula:
        `AND({UserId}='${safeUserId}', {Status}!='Archived')`,
      pageSize: 100
    })
    .all();

  return records.find(record =>
    String(record.id) === String(projectId) &&
    String(record.fields.UserId) === String(userId)
  ) || null;
}

// ============================================
// CREATE PROJECT
// ============================================

async function createProject(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const {
      name,
      description = '',
      aspectRatio = '16:9'
    } = req.body || {};

    if (
      typeof name !== 'string' ||
      name.trim().length < 2 ||
      name.trim().length > MAX_NAME_LENGTH
    ) {
      return sendError(
        res,
        400,
        `Project name must be between 2 and ${MAX_NAME_LENGTH} characters.`
      );
    }

    if (
      typeof description !== 'string' ||
      description.length > MAX_DESCRIPTION_LENGTH
    ) {
      return sendError(
        res,
        400,
        `Description cannot exceed ${MAX_DESCRIPTION_LENGTH} characters.`
      );
    }

    if (!ALLOWED_ASPECT_RATIOS.includes(aspectRatio)) {
      return sendError(
        res,
        400,
        'Aspect ratio must be 16:9, 9:16, or 1:1.'
      );
    }

    const now = new Date().toISOString();

    const record = await getTable(PROJECTS_TABLE).create({
      ProjectName: name.trim(),
      UserId: String(userId),
      Description: description.trim(),
      Status: 'Active',
      AspectRatio: aspectRatio,
      CreatedAt: now,
      UpdatedAt: now
    });

    return res.status(201).json({
      success: true,
      message: 'Project created successfully.',
      project: formatProject(record)
    });

  } catch (error) {
    console.error('[Project] Create failed:', error);

    return sendError(
      res,
      500,
      'Unable to create project right now.'
    );
  }
}

// ============================================
// GET ALL USER PROJECTS
// ============================================

async function getProjects(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const safeUserId = escapeFormulaString(userId);

    const records = await getTable(PROJECTS_TABLE)
      .select({
        filterByFormula:
          `AND({UserId}='${safeUserId}', {Status}!='Archived')`,
        sort: [
          {
            field: 'UpdatedAt',
            direction: 'desc'
          }
        ],
        pageSize: 100
      })
      .all();

    return res.status(200).json({
      success: true,
      count: records.length,
      projects: records.map(formatProject)
    });

  } catch (error) {
    console.error('[Project] List failed:', error);

    return sendError(
      res,
      500,
      'Unable to retrieve projects right now.'
    );
  }
}

// ============================================
// GET ONE PROJECT
// ============================================

async function getProject(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const { projectId } = req.params;

    const project = await findOwnedProject(
      projectId,
      userId
    );

    if (!project) {
      return sendError(res, 404, 'Project not found.');
    }

    return res.status(200).json({
      success: true,
      project: formatProject(project)
    });

  } catch (error) {
    console.error('[Project] Get failed:', error);

    return sendError(
      res,
      500,
      'Unable to retrieve project right now.'
    );
  }
}

// ============================================
// UPDATE PROJECT
// ============================================

async function updateProject(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const { projectId } = req.params;

    const project = await findOwnedProject(
      projectId,
      userId
    );

    if (!project) {
      return sendError(res, 404, 'Project not found.');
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
          `Project name must be between 2 and ${MAX_NAME_LENGTH} characters.`
        );
      }

      updates.ProjectName = body.name.trim();
    }

    if (
      Object.prototype.hasOwnProperty.call(body, 'description')
    ) {
      if (
        typeof body.description !== 'string' ||
        body.description.length > MAX_DESCRIPTION_LENGTH
      ) {
        return sendError(
          res,
          400,
          'Invalid project description.'
        );
      }

      updates.Description = body.description.trim();
    }

    if (
      Object.prototype.hasOwnProperty.call(body, 'aspectRatio')
    ) {
      if (
        !ALLOWED_ASPECT_RATIOS.includes(body.aspectRatio)
      ) {
        return sendError(
          res,
          400,
          'Invalid aspect ratio.'
        );
      }

      updates.AspectRatio = body.aspectRatio;
    }

    if (Object.keys(updates).length === 0) {
      return sendError(
        res,
        400,
        'No valid project fields provided for update.'
      );
    }

    updates.UpdatedAt = new Date().toISOString();

    const updatedRecord = await getTable(PROJECTS_TABLE)
      .update(projectId, updates);

    return res.status(200).json({
      success: true,
      message: 'Project updated successfully.',
      project: formatProject(updatedRecord)
    });

  } catch (error) {
    console.error('[Project] Update failed:', error);

    return sendError(
      res,
      500,
      'Unable to update project right now.'
    );
  }
}

// ============================================
// DELETE PROJECT (ARCHIVE)
// ============================================

async function deleteProject(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const { projectId } = req.params;

    const project = await findOwnedProject(
      projectId,
      userId
    );

    if (!project) {
      return sendError(res, 404, 'Project not found.');
    }

    const updatedRecord = await getTable(PROJECTS_TABLE)
      .update(projectId, {
        Status: 'Archived',
        UpdatedAt: new Date().toISOString()
      });

    return res.status(200).json({
      success: true,
      message: 'Project archived successfully.',
      project: formatProject(updatedRecord)
    });

  } catch (error) {
    console.error('[Project] Archive failed:', error);

    return sendError(
      res,
      500,
      'Unable to archive project right now.'
    );
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  createProject,
  getProjects,
  getProject,
  updateProject,
  deleteProject
};
