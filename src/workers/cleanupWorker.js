
const { getTable } = require('../config/database');

const PROCESSING_TIMEOUT_HOURS = 2;
const QUEUED_TIMEOUT_HOURS = 24;
const MAX_CLEANUP_RECORDS = 100;

function getJobsTable() {
  return getTable('GENERATION_JOBS');
}

async function findStaleJobs(status, ageHours, dateField) {
  const formula =
    `AND({Status}='${status}',` +
    `IS_BEFORE({${dateField}},DATEADD(NOW(),-${ageHours},'hours')))`;

  return getJobsTable().select({
    filterByFormula: formula,
    maxRecords: MAX_CLEANUP_RECORDS
  }).firstPage();
}

async function markJobFailed(record, reason) {
  const fields = {
    Status: 'Failed',
    Error: reason,
    CompletedAt: new Date().toISOString()
  };

  await getJobsTable().update(record.id, fields);

  return {
    jobId: record.id,
    previousStatus: record.fields.Status,
    status: 'Failed'
  };
}

async function recoverStaleProcessingJobs() {
  const records = await findStaleJobs(
    'Processing',
    PROCESSING_TIMEOUT_HOURS,
    'WorkerStartedAt'
  );

  const recovered = [];

  for (const record of records) {
    try {
      recovered.push(
        await markJobFailed(
          record,
          'Job exceeded the maximum processing time and was stopped by cleanup.'
        )
      );
    } catch (error) {
      console.error(
        `Could not recover processing job ${record.id}:`,
        error.message
      );
    }
  }

  return recovered;
}

async function expireOldQueuedJobs() {
  const records = await findStaleJobs(
    'Queued',
    QUEUED_TIMEOUT_HOURS,
    'CreatedAt'
  );

  const expired = [];

  for (const record of records) {
    try {
      expired.push(
        await markJobFailed(
          record,
          'Job expired because it remained queued for too long.'
        )
      );
    } catch (error) {
      console.error(
        `Could not expire queued job ${record.id}:`,
        error.message
      );
    }
  }

  return expired;
}

async function runCleanup() {
  const recovered = await recoverStaleProcessingJobs();
  const expired = await expireOldQueuedJobs();

  return {
    success: true,
    recoveredProcessingJobs: recovered.length,
    expiredQueuedJobs: expired.length,
    recovered,
    expired,
    completedAt: new Date().toISOString()
  };
}

module.exports = {
  recoverStaleProcessingJobs,
  expireOldQueuedJobs,
  runCleanup
};
