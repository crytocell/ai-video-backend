
'use strict';

const Airtable = require('airtable');
const env = require('./env');

// ============================================
// AIRTABLE CONFIGURATION
// ============================================

const apiKey = env.AIRTABLE_API_KEY;
const baseId = env.AIRTABLE_BASE_ID;

if (apiKey) {
  Airtable.configure({
    apiKey
  });
}

// Initialize the Airtable base.
// Missing credentials are reported when the database is used,
// rather than preventing unrelated files from loading.
const base = baseId
  ? Airtable.base(baseId)
  : null;

// ============================================
// TABLE NAME MAPPING
// ============================================

const TABLES = Object.freeze({
  USERS: 'Users',
  PROJECTS: 'Projects',
  CHARACTERS: 'Characters',
  CHARACTER_VOICES: 'CharacterVoices',
  SCENES: 'Scenes',
  GENERATION_JOBS: 'GenerationJobs',
  GENERATED_ASSETS: 'GeneratedAssets',
  PROVIDER_CONFIGS: 'ProviderConfigs',
  WEBHOOK_EVENTS: 'WebhookEvents'
});

// ============================================
// GET AIRTABLE TABLE
// ============================================

function getTable(name) {
  if (!name || typeof name !== 'string') {
    throw new Error(
      'A valid Airtable table name is required.'
    );
  }

  if (!apiKey || !baseId || !base) {
    throw new Error(
      'Airtable is not configured. Set AIRTABLE_API_KEY and AIRTABLE_BASE_ID.'
    );
  }

  // Accept either a mapping key such as GENERATION_JOBS
  // or an exact Airtable table name such as GenerationJobs.
  const tableName = TABLES[name] ||
    Object.values(TABLES).find(
      value => value === name
    );

  if (!tableName) {
    throw new Error(
      `Unknown Airtable table: ${name}`
    );
  }

  return base(tableName);
}

// ============================================
// CHECK DATABASE CONNECTION
// ============================================

async function checkDatabase() {
  try {
    if (!apiKey || !baseId || !base) {
      throw new Error(
        'Missing AIRTABLE_API_KEY or AIRTABLE_BASE_ID.'
      );
    }

    // A small read verifies that Airtable credentials,
    // base access, and the Users table are available.
    await getTable('USERS')
      .select({
        maxRecords: 1
      })
      .firstPage();

    return {
      success: true,
      connected: true,
      database: 'Airtable'
    };

  } catch (error) {
    console.error(
      '[Database] Airtable connection check failed:',
      error.message
    );

    return {
      success: false,
      connected: false,
      database: 'Airtable',
      error: error.message
    };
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
