
'use strict';

const {
  getTable,
  TABLES
} = require('../config/database');

const {
  processNextJob
} = require('./jobWorker');

const {
  monitorRender
} = require('./renderStatusMonitor');

const {
  withLock
} = require('../services/workerLock');

const DEFAULT_MONITOR_LIMIT = 5;
const MAX_MONITOR_LIMIT = 20;

// ============================================
// HELPERS
// ============================================

function normalizeLimit(value) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed) || parsed < 1) {
    return DEFAULT_MONITOR_LIMIT;
  }

  return Math.min(
    Math.floor(parsed),
    MAX_MONITOR_LIMIT
  );
}

function getJobTable() {
  return getTable(TABLES.GENERATION_JOBS);
}

function formatRenderJob(record) {
  const fields = record.fields || {};

  return {
    id: record.id,
    userId: fields.UserId || null,
    projectId: fields.ProjectId || null,
    sceneId: fields.SceneId || null,
    jobType: fields.JobType || null,
    provider: fields.Provider || null,
    providerTaskId: fields.ProviderTaskId || null,
    model: fields.Model || null,
    status: fields.Status || null,
    progress: Number(fields.Progress) || 0,
    workerHeartbeatAt: fields.WorkerHeartbeatAt || null,
    createdAt: fields.CreatedAt || null
  };
}

// ============================================
// FIND ACTIVE RENDER JOBS
// ============================================

async function getProcessingRenderJobs(limit = DEFAULT_MONITOR_LIMIT) {
  const maxRecords = normalizeLimit(limit);

  const table = getJobTable();

  const records = await table.select({
    filterByFormula:
      "AND({Status}='Processing',{JobType}='render',{ProviderTaskId}!='')",

    maxRecords,

    sort: [
      {
        field: 'WorkerHeartbeatAt',
        direction: 'asc'
      }
    ]
  }).all();

  return records.map(formatRenderJob);
}

// ============================================
// MONITOR ACTIVE RENDERS
// ============================================

async function monitorActiveRenders(limit = DEFAULT_MONITOR_LIMIT) {
  const jobs = await getProcessingRenderJobs(limit);

  const results = [];
  const errors = [];

  for (const job of jobs) {
    try {
      const result = await monitorRender(job.id);

      results.push({
        jobId: job.id,
        ...result
      });
    } catch (error) {
      const message =
        error.message || 'Render monitoring failed.';

      errors.push({
        jobId: job.id,
        error: message
      });

      console.error(
        `[WorkerScheduler] Render ${job.id}:`,
        message
      );
    }
  }

  return {
    success: errors.length === 0,
    checked: jobs.length,
    results,
    errors
  };
}

// ============================================
// RUN ONE WORKER CYCLE
// ============================================

async function runWorkerCycle(options = {}) {
  const monitorLimit = normalizeLimit(
    options.monitorLimit
  );

  const startedAt = new Date().toISOString();

  const lockResult = await withLock(
    'global-worker-scheduler',
    async ({ isLockLost }) => {
      const errors = [];

      let queuedJob = null;
      let renderChecks = null;

      // ----------------------------------------
      // 1. Process one queued job
      // ----------------------------------------

      if (isLockLost()) {
        return {
          success: false,
          skipped: true,
          reason: 'Scheduler lock was lost.'
        };
      }

      try {
        queuedJob = await processNextJob();
      } catch (error) {
        errors.push({
          stage: 'queue',
          error: error.message
        });

        console.error(
          '[WorkerScheduler] Queue processing:',
          error.message
        );
      }

      // ----------------------------------------
      // 2. Monitor active renders
      // ----------------------------------------

      if (isLockLost()) {
        return {
          success: false,
          skipped: true,
          reason: 'Scheduler lock was lost.',
          queuedJob,
          errors
        };
      }

      try {
        renderChecks = await monitorActiveRenders(
          monitorLimit
        );

        if (!renderChecks.success) {
          errors.push(...renderChecks.errors);
        }
      } catch (error) {
        errors.push({
          stage: 'render-monitor',
          error: error.message
        });

        console.error(
          '[WorkerScheduler] Render monitoring:',
          error.message
        );
      }

      // ----------------------------------------
      // 3. Return cycle results
      // ----------------------------------------

      return {
        success: errors.length === 0,
        startedAt,
        completedAt: new Date().toISOString(),
        queuedJob,
        renderChecks,
        errors
      };
    }
  );

  if (!lockResult || !lockResult.acquired) {
    return {
      success: true,
      skipped: true,
      reason: 'Another scheduler instance owns the lock.',
      startedAt,
      completedAt: new Date().toISOString()
    };
  }

  if (lockResult.lockLost) {
    return {
      success: false,
      skipped: true,
      reason: 'Scheduler lock was lost.',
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
