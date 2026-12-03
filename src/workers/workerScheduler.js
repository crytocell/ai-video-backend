
'use strict';

const { getTable, TABLES } = require('../config/database');

const jobQueue = require('../services/jobQueue');

const {
  processNextJob
} = require('./jobWorker');

const {
  monitorVideo
} = require('./videoStatusMonitor');

const {
  monitorRender
} = require('../workers/renderStatusMonitor');

const {
  withLock
} = require('../services/workerLock');

const DEFAULT_MONITOR_LIMIT = 5;
const MAX_MONITOR_LIMIT = 20;

function normalizeLimit(value) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed)) {
    return DEFAULT_MONITOR_LIMIT;
  }

  return Math.max(
    1,
    Math.min(
      MAX_MONITOR_LIMIT,
      Math.floor(parsed)
    )
  );
}

function parseJob(record) {
  if (!record) {
    return null;
  }

  return jobQueue.formatJob(record);
}

async function getActiveJobs(
  jobType,
  limit = DEFAULT_MONITOR_LIMIT
) {
  const allowedTypes = ['video', 'render'];

  if (!allowedTypes.includes(jobType)) {
    throw new Error(
      `Unsupported monitored job type: ${jobType}`
    );
  }

  const safeLimit = normalizeLimit(limit);

  const table = getTable(TABLES.GENERATION_JOBS);

  const records = await table.select({
    filterByFormula:
      `AND({Status}='Processing',{JobType}='${jobType}',{ProviderTaskId}!='')`,
    sort: [
      {
        field: 'CreatedAt',
        direction: 'asc'
      }
    ],
    maxRecords: safeLimit
  }).all();

  return records
    .map(parseJob)
    .filter(Boolean);
}

async function monitorJobs(
  jobs,
  monitorFunction,
  jobType
) {
  const results = [];
  const errors = [];

  for (const job of jobs) {
    try {
      const result = await monitorFunction(job);

      results.push({
        jobId: job.id,
        jobType,
        success: result?.success !== false,
        result
      });
    } catch (error) {
      const message =
        error?.message || 'Unknown monitoring error';

      errors.push({
        jobId: job.id,
        jobType,
        error: message
      });

      // Leave the job available for another monitoring attempt.
      try {
        await jobQueue.updateJob(job.id, {
          workerHeartbeatAt: new Date().toISOString()
        });
      } catch (updateError) {
        errors.push({
          jobId: job.id,
          jobType,
          error:
            `Could not update worker heartbeat: ${
              updateError?.message || 'Unknown error'
            }`
        });
      }
    }
  }

  return {
    checked: jobs.length,
    results,
    errors
  };
}

async function monitorActiveVideos(
  limit = DEFAULT_MONITOR_LIMIT
) {
  const jobs = await getActiveJobs(
    'video',
    limit
  );

  return monitorJobs(
    jobs,
    monitorVideo,
    'video'
  );
}

async function monitorActiveRenders(
  limit = DEFAULT_MONITOR_LIMIT
) {
  const jobs = await getActiveJobs(
    'render',
    limit
  );

  return monitorJobs(
    jobs,
    monitorRender,
    'render'
  );
}

async function runWorkerCycle(options = {}) {
  const monitorLimit = normalizeLimit(
    options.monitorLimit
  );

  return withLock(
    'global-worker-scheduler',
    async ({ isLockLost }) => {
      const startedAt = new Date().toISOString();

      const cycle = {
        success: true,
        startedAt,
        finishedAt: null,
        queuedJob: null,
        videos: {
          checked: 0,
          results: [],
          errors: []
        },
        renders: {
          checked: 0,
          results: [],
          errors: []
        },
        errors: []
      };

      // Stage 1: process one queued job.
      if (isLockLost()) {
        throw new Error('Worker scheduler lock was lost.');
      }

      try {
        cycle.queuedJob = await processNextJob();
      } catch (error) {
        cycle.errors.push({
          stage: 'queue',
          error:
            error?.message || 'Queued job processing failed.'
        });
      }

      // Stage 2: monitor active video generation jobs.
      if (isLockLost()) {
        throw new Error('Worker scheduler lock was lost.');
      }

      try {
        cycle.videos = await monitorActiveVideos(
          monitorLimit
        );
      } catch (error) {
        cycle.errors.push({
          stage: 'video-monitor',
          error:
            error?.message || 'Video monitoring failed.'
        });
      }

      // Stage 3: monitor active final render jobs.
      if (isLockLost()) {
        throw new Error('Worker scheduler lock was lost.');
      }

      try {
        cycle.renders = await monitorActiveRenders(
          monitorLimit
        );
      } catch (error) {
        cycle.errors.push({
          stage: 'render-monitor',
          error:
            error?.message || 'Render monitoring failed.'
        });
      }

      cycle.finishedAt = new Date().toISOString();

      cycle.success =
        cycle.errors.length === 0 &&
        cycle.videos.errors.length === 0 &&
        cycle.renders.errors.length === 0;

      return cycle;
    }
  );
}

module.exports = {
  DEFAULT_MONITOR_LIMIT,
  MAX_MONITOR_LIMIT,
  normalizeLimit,
  parseJob,
  getActiveJobs,
  monitorActiveVideos,
  monitorActiveRenders,
  runWorkerCycle
};
