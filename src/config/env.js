
require('dotenv').config();

const required = [
  'AIRTABLE_API_KEY',
  'AIRTABLE_BASE_ID',
  'JWT_SECRET'
];

const missing = required.filter(
  key => !process.env[key]
);

if (missing.length) {
  throw new Error(
    `Missing environment variables: ${missing.join(', ')}`
  );
}

if (process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must contain at least 32 characters');
}

module.exports = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  AIRTABLE_API_KEY: process.env.AIRTABLE_API_KEY,
  AIRTABLE_BASE_ID: process.env.AIRTABLE_BASE_ID,
  JWT_SECRET: process.env.JWT_SECRET,
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  APP_URL: process.env.APP_URL || 'http://localhost:8888'
};
