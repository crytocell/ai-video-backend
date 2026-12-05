
'use strict';

const { getTable } = require('../config/database');

const PROJECTS_TABLE = 'PROJECTS';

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

function isValidAspectRatio(value) {
  return ALLOWED_ASPECT_RATIOS.includes(value);
}

function sendError(res, status, message) {
  return res.status(status).json({
    success: false,
    message
  });
}

async function findOwnedProject(projectId, userId) {
  if (!projectId || !userId) {
    return null;
  }

  const record = await getTable(PROJECTS_TABLE).find(projectId);

  if (!record) {
    return null;
  }

  if (String(record.fields.UserId) !== String(userId)) {
    return null;
  }

  if (
    String(record.fields.Status || 'Active').toLowerCase() ===
    'archived'
  ) {
    return null;
  }

  return record;
}

// ============================================
// CREATE PROJECT
// POST /api/projects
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
      name.trim().length > 100
    ) {
      return sendError(
        res,
        400,
        'Project name must be between 2 and 100 characters.'
      );
    }

    if (
      typeof description !== 'string' ||
      description.length > 2000
    ) {
      return sendError(
        res,
        400,
        'Description must not exceed 2000 characters.'
      );
    }

    if (!isValidAspectRatio(aspectRatio)) {
      return sendError(
        res,
        400,
        'Invalid aspect ratio. Use 16:9, 9:16, or 1:1.'
      );
    }

    const now = new Date().toISOString();

    const records = await getTable(PROJECTS_TABLE).create([
      {
        fields: {
          ProjectName: name.trim(),
          UserId: String(userId),
          Description: description.trim(),
          Status: 'Active',
          AspectRatio: aspectRatio,
          CreatedAt: now,
          UpdatedAt: now
        }
      }
    ]);

    return res.status(201).json({
      success: true,
      message: 'Project created successfully.',
      project: formatProject(records[0])
    });

  } catch (error) {
    console.error('Create project error:', error);

    return sendError(
      res,
      500,
      'Unable to create project right now.'
    );
  }
}

// ============================================
// GET ALL USER PROJECTS
// GET /api/projects
// ============================================

async function getProjects(req, res) {
  try {
    const userId = getUserId(req);

    if (!userId) {
      return sendError(res, 401, 'Authentication required.');
    }

    const safeUserId = String(userId)
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'");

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
    console.error('Get projects error:', error);

    return sendError(
      res,
      500,
      'Unable to retrieve projects right now.'
    );
  }
}

// ============================================
// GET ONE PROJECT
// GET /api/projects/:projectId
// ============================================

async function getProject(req, res) {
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

    return res.status(200).json({
      success: true,
      project: formatProject(project)
    });

  } catch (error) {
    console.error('Get project error:', error);

    if (error.statusCode === 404) {
      return sendError(res, 404, 'Project not found.');
    }

    return sendError(
      res,
      500,
      'Unable to retrieve this project.'
    );
  }
}

// ============================================
// UPDATE PROJECT
// PUT /api/projects/:projectId
// ============================================

async function updateProject(req, res) {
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

    const {
      name,
      description,
      aspectRatio
    } = req.body || {};

    const updates = {};

    if (name !== undefined) {
      if (
        typeof name !== 'string' ||
        name.trim().length < 2 ||
        name.trim().length > 100
      ) {
        return sendError(
          res,
          400,
          'Project name must be between 2 and 100 characters.'
        );
      }

      updates.ProjectName = name.trim();
    }

    if (description !== undefined) {
      if (
        typeof description !== 'string' ||
        description.length > 2000
      ) {
        return sendError(
          res,
          400,
          'Description must not exceed 2000 characters.'
        );
      }

      updates.Description = description.trim();
    }

    if (aspectRatio !== undefined) {
      if (!isValidAspectRatio(aspectRatio)) {
        return sendError(
          res,
          400,
          'Invalid aspect ratio. Use 16:9, 9:16, or 1:1.'
        );
      }

      updates.AspectRatio = aspectRatio;
    }

    if (Object.keys(updates).length === 0) {
      return sendError(
        res,
        400,
        'Provide at least one valid field to update.'
      );
    }

    updates.UpdatedAt = new Date().toISOString();

    const updatedRecords = await getTable(PROJECTS_TABLE).update([
      {
        id: project.id,
        fields: updates
      }
    ]);

    return res.status(200).json({
      success: true,
      message: 'Project updated successfully.',
      project: formatProject(updatedRecords[0])
    });

  } catch (error) {
    console.error('Update project error:', error);

    return sendError(
      res,
      500,
      'Unable to update project right now.'
    );
  }
}

// ============================================
// ARCHIVE PROJECT
// DELETE /api/projects/:projectId
// ============================================

async function deleteProject(req, res) {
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

    await getTable(PROJECTS_TABLE).update([
      {
        id: project.id,
        fields: {
          Status: 'Archived',
          UpdatedAt: new Date().toISOString()
        }
      }
    ]);

    return res.status(200).json({
      success: true,
      message: 'Project archived successfully.'
    });

  } catch (error) {
    console.error('Archive project error:', error);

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
