'use strict';

const Airtable = require('airtable');
const env = require('./env');

// ============================================
// TABLE NAMES AND IDS
// ============================================

const TABLES = Object.freeze({
  USERS: 'Users',
  PROJECTS: 'tblAhkOFFtE9oNTAK',
  CHARACTERS: 'tbl9F2l2TMhk5OXcZ',
  CHARACTER_VOICES: 'CharacterVoices',
  SCENES: 'Scenes',
  GENERATION_JOBS: 'tbljqeqQaUSp2cQiW', // Hardcoded correct Table ID for JOBS
  GENERATED_ASSETS: 'GeneratedAssets',
  PROVIDER_CONFIGS: 'ProviderConfigs',
  WEBHOOK_EVENTS: 'WebhookEvents'
});

// ============================================
// VALIDATE ENVIRONMENT
// ============================================

if (!env.AIRTABLE_API_KEY) {
  console.warn('[Database] AIRTABLE_API_KEY is not configured.');
}

if (!env.AIRTABLE_BASE_ID) {
  console.warn('[Database] AIRTABLE_BASE_ID is not configured.');
}

// ============================================
// AIRTABLE CONFIGURATION
// ============================================

Airtable.configure({
  apiKey: env.AIRTABLE_API_KEY
});

const base = env.AIRTABLE_BASE_ID
  ? Airtable.base(env.AIRTABLE_BASE_ID)
  : null;

// ============================================
// GET TABLE
// ============================================

function getTable(tableName) {
  if (!base) {
    throw new Error(
      'Airtable is not configured. Check AIRTABLE_BASE_ID.'
    );
  }

  // Accept logical table keys such as PROJECTS
  // and configured Airtable table names or IDs.
  const resolvedTable = Object.prototype.hasOwnProperty.call(
    TABLES,
    tableName
  )
    ? TABLES[tableName]
    : tableName;

  if (!Object.values(TABLES).includes(resolvedTable)) {
    throw new Error(
      `Unknown Airtable table: ${tableName}`
    );
  }

  return base(resolvedTable);
}

// ============================================
// CHECK DATABASE CONNECTION
// ============================================

async function checkDatabase() {
  if (!env.AIRTABLE_API_KEY || !env.AIRTABLE_BASE_ID) {
    throw new Error(
      'Missing AIRTABLE_API_KEY or AIRTABLE_BASE_ID.'
    );
  }

  try {
    // Verify that the Users table exists and is accessible.
    await getTable(TABLES.USERS)
      .select({
        maxRecords: 1
      })
      .firstPage();

    return {
      success: true,
      message: 'Airtable connection successful.'
    };
  } catch (error) {
    console.error(
      '[Database] Airtable connection failed:',
      error.message
    );

    throw new Error(
      `Airtable database connection failed: ${error.message}`
    );
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  base,
  TABLES,
  getTable,
  checkDatabase
};