
'use strict';

const path = require('path');
const { getTable } = require('../config/database');
const { saveMedia, removeMedia } = require('../services/mediaService');

const PROJECTS_TABLE = 'PROJECTS';
const CHARACTERS_TABLE = 'CHARACTERS';
const ASSETS_TABLE = 'GENERATED_ASSETS';

const ALLOWED_IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp'
];

function escapeFormulaValue(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function getField(record, name) {
  return record.fields?.[name] ?? null;
}

async function findUserProject(projectId, userId) {
  const formula =
    `AND(RECORD_ID()='${escapeFormulaValue(projectId)}', ` +
    `{UserId}='${escapeFormulaValue(userId)}')`;

  const records = await getTable(PROJECTS_TABLE)
    .select({ filterByFormula: formula, maxRecords: 1 })
    .firstPage();

  return records[0] || null;
}

async function findUserCharacter(characterId, userId) {
  const formula =
    `AND(RECORD_ID()='${escapeFormulaValue(characterId)}', ` +
    `{UserId}='${escapeFormulaValue(userId)}')`;

  const records = await getTable(CHARACTERS_TABLE)
    .select({ filterByFormula: formula, maxRecords: 1 })
    .firstPage();

  return records[0] || null;
}

function getStoredMediaKey(result) {
  if (typeof result === 'string') return result;

  return result?.storageKey || result?.key || result?.path || null;
}

async function uploadImage(req, res, next) {
  let savedMedia = null;

  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'Choose an image to upload.'
      });
    }

    if (!ALLOWED_IMAGE_TYPES.includes(req.file.mimetype)) {
      return res.status(400).json({
        success: false,
        message: 'Only JPG, PNG, and WEBP images are supported.'
      });
    }

    const { projectId, characterId } = req.body || {};

    let project = null;
    let character = null;

    if (characterId) {
      character = await findUserCharacter(
        characterId,
        req.user.id
      );

      if (!character) {
        return res.status(404).json({
          success: false,
          message: 'Character not found.'
        });
      }

      const characterProjectId = getField(character, 'ProjectId');

      if (projectId && projectId !== characterProjectId) {
        return res.status(400).json({
          success: false,
          message: 'The character does not belong to this project.'
        });
      }

      if (characterProjectId) {
        project = await findUserProject(
          characterProjectId,
          req.user.id
        );

        if (!project) {
          return res.status(404).json({
            success: false,
            message: 'Character project not found.'
          });
        }
      }
    } else if (projectId) {
      project = await findUserProject(projectId, req.user.id);

      if (!project) {
        return res.status(404).json({
          success: false,
          message: 'Project not found.'
        });
      }
    }

    const originalName = path.basename(
      req.file.originalname || 'image'
    );

    const category = characterId ? 'characters' : 'images';

    savedMedia = await saveMedia({
      userId: req.user.id,
      category,
      fileName: originalName,
      contentType: req.file.mimetype,
      buffer: req.file.buffer
    });

    const storageKey = getStoredMediaKey(savedMedia);

    if (!storageKey) {
      throw new Error(
        'Media storage did not return a storage key.'
      );
    }

    if (character) {
      await getTable(CHARACTERS_TABLE).update(character.id, {
        ReferenceImageKey: storageKey
      });
    }

    const assetFields = {
      Name: originalName,
      UserId: req.user.id,
      Type: 'image',
      StorageKey: storageKey,
      ContentType: req.file.mimetype,
      FileSize: req.file.size,
      CreatedAt: new Date().toISOString()
    };

    if (project) {
      assetFields.ProjectId = project.id;
    }

    if (characterId) {
      assetFields.SceneId = '';
    }

    const asset = await getTable(ASSETS_TABLE).create(assetFields);

    return res.status(201).json({
      success: true,
      message: character
        ? 'Character reference image uploaded.'
        : 'Image uploaded successfully.',
      data: {
        assetId: asset.id,
        projectId: project?.id || null,
        characterId: character?.id || null,
        storageKey,
        contentType: req.file.mimetype,
        fileSize: req.file.size,
        createdAt: assetFields.CreatedAt
      }
    });
  } catch (error) {
    if (savedMedia) {
      const storageKey = getStoredMediaKey(savedMedia);

      if (storageKey) {
        try {
          await removeMedia({
            userId: req.user.id,
            storageKey
          });
        } catch (cleanupError) {
          console.error(
            'Uploaded media cleanup failed:',
            cleanupError.message
          );
        }
      }
    }

    next(error);
  }
}

module.exports = {
  uploadImage
};
