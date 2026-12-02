
const Airtable = require('airtable');
const env = require('./env');

Airtable.configure({
  apiKey: env.AIRTABLE_API_KEY
});

const base = Airtable.base(env.AIRTABLE_BASE_ID);

const TABLES = Object.freeze({
  USERS: 'Users',
  PROJECTS: 'Projects',
  CHARACTERS: 'Characters',
  CHARACTER_VOICES: 'CharacterVoices',
  SCENES: 'Scenes',
  GENERATION_JOBS: 'GenerationJobs',
  GENERATED_ASSETS: 'GeneratedAssets',
  PROVIDER_CONFIGS: 'ProviderConfigs',
  CREDIT_TRANSACTIONS: 'CreditTransactions',
  SUBSCRIPTIONS: 'Subscriptions',
  WEBHOOK_EVENTS: 'WebhookEvents'
});

const getTable = (name) => {
  const tableName = TABLES[name];

  if (!tableName) {
    throw new Error(`Unknown Airtable table: ${name}`);
  }

  return base(tableName);
};

const checkDatabase = async () => {
  const records = await getTable('USERS')
    .select({ maxRecords: 1 })
    .firstPage();

  return {
    connected: true,
    table: TABLES.USERS,
    accessible: Array.isArray(records)
  };
};

module.exports = {
  base,
  TABLES,
  getTable,
  checkDatabase
};
