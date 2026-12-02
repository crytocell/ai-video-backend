
'use strict';

const { getTable } = require('../config/database');
const { processNextJob } = require('./jobWorker');
const { monitorRenderJob } = require('./renderStatusMonitor');
const { withLock } = require('../services/workerLock');

async function getProcessingRenderJobs(limit = 5) {
  const table = getTable('GENERATION_JOBS');

  const records = await table.select({
    filterByFormula:
      "AND({Status}='Processing',{JobType}='render',{ProviderTaskId}!='')",
    sort: [
      {
        field: 'CreatedAt',
        direction: 'asc'
      }
    ],
    maxRecords: limit
  }).all();

  return records.map(record => ({
    id: record.id,
    userId: record.fields.UserId,
    projectId: record.fields.ProjectId,
    providerTaskId: record.fields.ProviderTaskId
  }));
}

async function monitorActiveRenders(limit = 5) {
  const jobs = await getProcessingRenderJobs(limit);
  const results = [];

  for (const job of jobs) {
    try {
      const result = await monitorRenderJob(job.id);

      results.push({
        jobId: job.id,
        success: result?.success !== false,
        result
      });
    } catch (error) {
      console.error(
        `[WorkerScheduler] Render monitoring failed for ${job.id}:`,
        error
      );

      results.push({
        jobId: job.id,
        success: false,
        error: error.message
      });
    }
  }

  return results;
}

// ============================================
// RUN ONE SCHEDULED WORKER CYCLE
// ============================================

async function runWorkerCycle(options = {}) {
  const monitorLimit = Math.max(
    1,
    Math.min(Number(options.monitorLimit) || 5, 10)
  );

  const locked = await withLock(
    'global-worker-scheduler',
    async () => {
      let queuedJob;
      const errors = [];

      try {
        queuedJob = await processNextJob();
      } catch (error) {
        console.error(
          '[WorkerScheduler] Queue processing failed:',
          error
        );

        errors.push({
          task: 'queue',
          error: error.message
        });
      }

      let renderChecks = [];

      try {
        renderChecks = await monitorActiveRenders(monitorLimit);
      } catch (error) {
        console.error(
          '[WorkerScheduler] Render monitoring cycle failed:',
          error
        );

        errors.push({
          task: 'render-monitor',
          error: error.message
        });
      }

      return {
        success: errors.length === 0,
        queuedJob,
        renderChecks,
        errors
      };
    }
  );

  if (!locked.acquired) {
    return {
      success: true,
      skipped: true,
      message: 'Another worker cycle is already running.'
    };
  }

  return locked.result;
}

module.exports = {
  getProcessingRenderJobs,
  monitorActiveRenders,
  runWorkerCycle
};
