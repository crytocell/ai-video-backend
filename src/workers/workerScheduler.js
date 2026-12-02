
'use strict';

const { getTable } = require('../config/database');

const {
  processNextJob
} = require('./jobWorker');

const {
  monitorRenderJob
} = require('./renderStatusMonitor');

const MAX_RENDER_CHECKS = 5;

// ============================================
// FIND RENDERS WAITING FOR COMPLETION
// ============================================

async function getProcessingRenderJobs(limit = MAX_RENDER_CHECKS) {
  const safeLimit = Math.max(
    1,
    Math.min(Number(limit) || MAX_RENDER_CHECKS, 20)
  );

  const records = await getTable('GENERATION_JOBS')
    .select({
      filterByFormula:
        "AND({Status}='Processing',{JobType}='render',{ProviderTaskId}!='')",
      sort: [
        {
          field: 'CreatedAt',
          direction: 'asc'
        }
      ],
      maxRecords: safeLimit
    })
    .firstPage();

  return records.map(record => ({
    id: record.id,
    providerTaskId: record.fields.ProviderTaskId
  }));
}

// ============================================
// MONITOR ACTIVE RENDERS
// ============================================

async function monitorActiveRenders(limit = MAX_RENDER_CHECKS) {
  const jobs = await getProcessingRenderJobs(limit);

  const results = [];

  for (const job of jobs) {
    try {
      const result = await monitorRenderJob(job.id);

      results.push({
        jobId: job.id,
        success: result.success,
        finished: result.finished || false,
        transferPending: result.transferPending || false,
        progress: result.progress ?? null,
        error: result.error || null
      });
    } catch (error) {
      console.error(
        `[WorkerScheduler] Render monitoring failed: ${job.id}`,
        error.message
      );

      // Keep the job Processing so a later cycle can retry.
      results.push({
        jobId: job.id,
        success: false,
        finished: false,
        error: error.message
      });
    }
  }

  return results;
}

// ============================================
// RUN ONE WORKER CYCLE
// ============================================

async function runWorkerCycle(options = {}) {
  const monitorLimit = Math.max(
    1,
    Math.min(
      Number(options.monitorLimit) || MAX_RENDER_CHECKS,
      20
    )
  );

  console.log('[WorkerScheduler] Starting worker cycle.');

  const summary = {
    success: true,
    startedAt: new Date().toISOString(),
    queuedJob: null,
    renderChecks: [],
    errors: []
  };

  // Process at most one new job per invocation.
  try {
    summary.queuedJob = await processNextJob();
  } catch (error) {
    console.error(
      '[WorkerScheduler] Queue processing failed:',
      error.message
    );

    summary.errors.push({
      stage: 'queue',
      message: error.message
    });

    summary.success = false;
  }

  // Check renders already waiting for completion.
  try {
    summary.renderChecks = await monitorActiveRenders(
      monitorLimit
    );
  } catch (error) {
    console.error(
      '[WorkerScheduler] Render monitoring cycle failed:',
      error.message
    );

    summary.errors.push({
      stage: 'render-monitor',
      message: error.message
    });

    summary.success = false;
  }

  summary.completedAt = new Date().toISOString();

  console.log('[WorkerScheduler] Cycle finished.');

  return summary;
}

module.exports = {
  runWorkerCycle,
  monitorActiveRenders,
  getProcessingRenderJobs
};
