
'use strict';

const path = require('path');

const { getTable } = require('../config/database');
const {
  saveMedia,
  removeMedia
} = require('../services/mediaService');

const PROJECTS_TABLE = 'PROJECTS';
const CHARACTERS_TABLE = 'CHARACTERS';
const ASSETS_TABLE = 'GENERATED_ASSETS';

const ALLOWED_IMAGE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp'
];

const MAX_IMAGE_SIZE = 8 * 1024 * 1024;

function escapeFormulaValue(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function getField(record, name) {
  return record?.fields?.[name] ?? null;
}

function getStoredMediaKey(result) {
  if (typeof result === 'string') {
    return result;
  }

  return (
    result?.storageKey ||
    result?.key ||
    result?.path ||
    null
  );
}

function sanitizeFileName(fileName) {
  return path
    .basename(fileName || 'image')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 150);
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

function validateUploadedImage(file) {
  if (!file) {
    return 'Choose an image to upload.';
  }

  if (!ALLOWED_IMAGE_TYPES.includes(file.mimetype)) {
    return 'Only JPG, PNG, and WEBP images are supported.';
  }

  if (!file.size || file.size > MAX_IMAGE_SIZE) {
    return 'Image must be smaller than 8 MB.';
  }

  if (!Buffer.isBuffer(file.buffer)) {
    return 'Uploaded image data is invalid.';
  }

  return null;
}

async function uploadImage(req, res, next) {
  let savedStorageKey = null;
  let createdAssetId = null;
  let previousReferenceKey = null;
  let characterUpdated = false;

  try {
    const validationError = validateUploadedImage(req.file);

    if (validationError) {
      return res.status(400).json({
        success: false,
        message: validationError
      });
    }

    const projectId = req.body?.projectId || null;
    const characterId =
      req.params.characterId ||
      req.body?.characterId ||
      null;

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

      previousReferenceKey = getField(
        character,
        'ReferenceImageKey'
      );

      const characterProjectId = getField(
        character,
        'ProjectId'
      );

      if (
        projectId &&
        projectId !== characterProjectId
      ) {
        return res.status(400).json({
          success: false,
          message: 'Character does not belong to this project.'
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
      project = await findUserProject(
        projectId,
        req.user.id
      );

      if (!project) {
        return res.status(404).json({
          success: false,
          message: 'Project not found.'
        });
      }
    }

    const fileName = sanitizeFileName(
      req.file.originalname
    );

    const category = characterId
      ? 'characters'
      : 'images';

    const savedMedia = await saveMedia({
      userId: req.user.id,
      category,
      fileName,
      contentType: req.file.mimetype,
      buffer: req.file.buffer
    });

    savedStorageKey = getStoredMediaKey(savedMedia);

    if (!savedStorageKey) {
      throw new Error(
        'Storage service did not return a storage key.'
      );
    }

    if (character) {
      await getTable(CHARACTERS_TABLE).update(
        character.id,
        {
          ReferenceImageKey: savedStorageKey
        }
      );

      characterUpdated = true;
    }

    const createdAt = new Date().toISOString();

    const assetFields = {
      Name: fileName,
      UserId: req.user.id,
      Type: 'image',
      StorageKey: savedStorageKey,
      ContentType: req.file.mimetype,
      FileSize: req.file.size,
      CreatedAt: createdAt
    };

    if (project) {
      assetFields.ProjectId = project.id;
    }

    if (character) {
      assetFields.CharacterId = character.id;
    }

    const asset = await getTable(ASSETS_TABLE).create(
      assetFields
    );

    createdAssetId = asset.id;

    // Keep the previous image until the new upload and
    // asset record have both succeeded.
    if (
      character &&
      previousReferenceKey &&
      previousReferenceKey !== savedStorageKey
    ) {
      try {
        await removeMedia({
          userId: req.user.id,
          storageKey: previousReferenceKey
        });
      } catch (cleanupError) {
        console.error(
          'Previous character image cleanup failed:',
          cleanupError.message
        );
      }
    }

    return res.status(201).json({
      success: true,
      message: character
        ? 'Character reference image uploaded successfully.'
        : 'Image uploaded successfully.',
      data: {
        assetId: asset.id,
        projectId: project?.id || null,
        characterId: character?.id || null,
        storageKey: savedStorageKey,
        fileName,
        contentType: req.file.mimetype,
        fileSize: req.file.size,
        createdAt
      }
    });
  } catch (error) {
    // Best-effort rollback if the Airtable operation fails.
    if (createdAssetId) {
      try {
        await getTable(ASSETS_TABLE).destroy(
          createdAssetId
        );
      } catch (cleanupError) {
        console.error(
          'Asset record rollback failed:',
          cleanupError.message
        );
      }
    }

    if (characterUpdated && req.params.characterId) {
      try {
        await getTable(CHARACTERS_TABLE).update(
          req.params.characterId,
          {
            ReferenceImageKey: previousReferenceKey || ''
          }
        );
      } catch (cleanupError) {
        console.error(
          'Character reference rollback failed:',
          cleanupError.message
        );
      }
    }

    if (savedStorageKey) {
      try {
        await removeMedia({
          userId: req.user.id,
          storageKey: savedStorageKey
        });
      } catch (cleanupError) {
        console.error(
          'Uploaded media rollback failed:',
          cleanupError.message
        );
      }
    }

    next(error);
  }
}

module.exports = {
  uploadImage
};
