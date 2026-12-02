
'use strict';

const { getTable } = require('../config/database');

const {
  processNextJob
} = require('./jobWorker');

const {
  monitorRenderJob
} = require('./renderStatusMonitor');

const {
  withLock
} = require('../services/workerLock');

const TABLE_NAME = 'GENERATION_JOBS';

const DEFAULT_MONITOR_LIMIT = 5;
const MAX_MONITOR_LIMIT = 20;

// ============================================
// HELPERS
// ============================================

function getField(record, field) {
  return record.fields?.[field] ?? null;
}

function normalizeLimit(value, fallback = DEFAULT_MONITOR_LIMIT) {
  const number = Number(value);

  if (!Number.isFinite(number) || number < 1) {
    return fallback;
  }

  return Math.min(
    Math.floor(number),
    MAX_MONITOR_LIMIT
  );
}

// ============================================
// GET ACTIVE RENDER JOBS
// ============================================

async function getProcessingRenderJobs(limit = DEFAULT_MONITOR_LIMIT) {
  const safeLimit = normalizeLimit(limit);

  const table = getTable(TABLE_NAME);

  const records = await table.select({
    filterByFormula:
      "AND({Status}='Processing',{JobType}='render',{ProviderTaskId}!='')",

    // Oldest heartbeat first: renders not checked recently
    // are monitored before recently checked renders.
    sort: [
      {
        field: 'WorkerHeartbeatAt',
        direction: 'asc'
      }
    ],

    maxRecords: safeLimit
  }).all();

  return records.map(record => ({
    id: record.id,
    userId: getField(record, 'UserId'),
    projectId: getField(record, 'ProjectId'),
    provider: getField(record, 'Provider'),
    providerTaskId: getField(record, 'ProviderTaskId'),
    status: getField(record, 'Status'),
    progress: Number(getField(record, 'Progress') || 0),
    workerHeartbeatAt: getField(record, 'WorkerHeartbeatAt'),
    createdAt:
      getField(record, 'CreatedAt') ||
      record._rawJson?.createdTime ||
      null
  }));
}

// ============================================
// MONITOR ACTIVE RENDERS
// ============================================

async function monitorActiveRenders(options = {}) {
  const limit = normalizeLimit(
    options.limit,
    DEFAULT_MONITOR_LIMIT
  );

  const isLockLost =
    typeof options.isLockLost === 'function'
      ? options.isLockLost
      : () => false;

  const jobs = await getProcessingRenderJobs(limit);

  const results = [];
  const errors = [];

  for (const job of jobs) {
    if (isLockLost()) {
      errors.push({
        jobId: job.id,
        error: 'Scheduler lock was lost. Remaining renders were skipped.'
      });

      break;
    }

    try {
      const result = await monitorRenderJob(job.id);

      results.push({
        jobId: job.id,
        ...result
      });

    } catch (error) {
      console.error(
        `[WorkerScheduler] Render monitor failed for ${job.id}:`,
        error.message
      );

      errors.push({
        jobId: job.id,
        error: error.message
      });
    }
  }

  return {
    checked: results.length,
    errors,
    results
  };
}

// ============================================
// RUN ONE WORKER CYCLE
// ============================================

async function runWorkerCycle(options = {}) {
  const monitorLimit = normalizeLimit(
    options.monitorLimit,
    DEFAULT_MONITOR_LIMIT
  );

  const lockResult = await withLock(
    'global-worker-scheduler',

    async ({ isLockLost }) => {
      const errors = [];

      let queuedJob = null;
      let renderChecks = {
        checked: 0,
        errors: [],
        results: []
      };

      // ======================================
      // PROCESS ONE QUEUED JOB
      // ======================================

      if (!isLockLost()) {
        try {
          queuedJob = await processNextJob();

        } catch (error) {
          console.error(
            '[WorkerScheduler] Queued job processing failed:',
            error.message
          );

          errors.push({
            stage: 'queued-job',
            error: error.message
          });
        }
      }

      // ======================================
      // MONITOR ACTIVE RENDERS
      // ======================================

      if (!isLockLost()) {
        try {
          renderChecks = await monitorActiveRenders({
            limit: monitorLimit,
            isLockLost
          });

          errors.push(
            ...renderChecks.errors.map(item => ({
              stage: 'render-monitor',
              ...item
            }))
          );

        } catch (error) {
          console.error(
            '[WorkerScheduler] Render monitoring failed:',
            error.message
          );

          errors.push({
            stage: 'render-monitor',
            error: error.message
          });
        }
      }

      return {
        success: errors.length === 0,
        queuedJob,
        renderChecks,
        errors
      };
    }
  );

  // Another scheduler instance owns the lock.
  if (!lockResult.acquired) {
    return {
      success: true,
      skipped: true,
      message: 'Another worker cycle is already running.'
    };
  }

  if (lockResult.lockLost) {
    return {
      success: false,
      lockLost: true,
      message: 'The scheduler lost its lock during execution.',
      result: lockResult.result || null
    };
  }

  return lockResult.result;
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  getProcessingRenderJobs,
  monitorActiveRenders,
  runWorkerCycle
};
