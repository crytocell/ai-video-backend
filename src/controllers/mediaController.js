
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

// ============================================
// HELPERS
// ============================================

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

function matchesImageSignature(file) {
  const buffer = file.buffer;

  if (!Buffer.isBuffer(buffer)) {
    return false;
  }

  if (file.mimetype === 'image/jpeg') {
    return (
      buffer.length >= 3 &&
      buffer[0] === 0xFF &&
      buffer[1] === 0xD8 &&
      buffer[2] === 0xFF
    );
  }

  if (file.mimetype === 'image/png') {
    return (
      buffer.length >= 8 &&
      buffer.subarray(0, 8).equals(
        Buffer.from([
          0x89, 0x50, 0x4E, 0x47,
          0x0D, 0x0A, 0x1A, 0x0A
        ])
      )
    );
  }

  if (file.mimetype === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    );
  }

  return false;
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

  if (
    !Number.isFinite(file.size) ||
    file.size <= 0 ||
    file.size > MAX_IMAGE_SIZE
  ) {
    return 'Image must be larger than 0 bytes and no larger than 8 MB.';
  }

  if (
    !Buffer.isBuffer(file.buffer) ||
    file.buffer.length !== file.size
  ) {
    return 'Uploaded image data is invalid.';
  }

  if (!matchesImageSignature(file)) {
    return 'The uploaded file does not match its declared image type.';
  }

  return null;
}

// ============================================
// UPLOAD IMAGE
// ============================================

async function uploadImage(req, res, next) {
  let savedStorageKey = null;
  let createdAssetId = null;
  let previousReferenceKey = null;
  let updatedCharacterId = null;
  let userId = null;

  try {
    userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required.'
      });
    }

    const validationError = validateUploadedImage(
      req.file
    );

    if (validationError) {
      return res.status(400).json({
        success: false,
        message: validationError
      });
    }

    const projectId = req.body?.projectId || null;

    const characterId =
      req.params?.characterId ||
      req.body?.characterId ||
      null;

    let project = null;
    let character = null;

    // Verify character ownership and project association.
    if (characterId) {
      character = await findUserCharacter(
        characterId,
        userId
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
        String(projectId) !== String(characterProjectId)
      ) {
        return res.status(400).json({
          success: false,
          message: 'Character does not belong to this project.'
        });
      }

      if (characterProjectId) {
        project = await findUserProject(
          characterProjectId,
          userId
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
        userId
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

    // Save the actual image.
    const savedMedia = await saveMedia({
      userId,
      category,
      fileName,
      contentType: req.file.mimetype,
      buffer: req.file.buffer
    });

    savedStorageKey = getStoredMediaKey(savedMedia);

    if (
      typeof savedStorageKey !== 'string' ||
      !savedStorageKey.trim()
    ) {
      throw new Error(
        'Storage service did not return a valid storage key.'
      );
    }

    // Update character reference if applicable.
    if (character) {
      await getTable(CHARACTERS_TABLE).update(
        character.id,
        {
          ReferenceImageKey: savedStorageKey
        }
      );

      // Track the actual character ID so rollback works
      // whether the ID came from the URL or request body.
      updatedCharacterId = character.id;
    }

    const createdAt = new Date().toISOString();

    const assetFields = {
      Name: fileName,
      UserId: userId,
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

    // Register the uploaded file in Airtable.
    const asset = await getTable(ASSETS_TABLE).create(
      assetFields
    );

    createdAssetId = asset.id;

    // Delete the old image only after the new upload
    // and its asset record have both succeeded.
    if (
      character &&
      previousReferenceKey &&
      previousReferenceKey !== savedStorageKey
    ) {
      try {
        await removeMedia({
          userId,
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
    // ========================================
    // ROLLBACK
    // ========================================

    if (updatedCharacterId) {
      try {
        await getTable(CHARACTERS_TABLE).update(
          updatedCharacterId,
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

    if (savedStorageKey && userId) {
      try {
        await removeMedia({
          userId,
          storageKey: savedStorageKey
        });
      } catch (cleanupError) {
        console.error(
          'Uploaded media rollback failed:',
          cleanupError.message
        );
      }
    }

    return next(error);
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  uploadImage
};
