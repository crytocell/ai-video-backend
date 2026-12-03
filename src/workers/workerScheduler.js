
'use strict';

const {
  getTable,
  TABLES
} = require('../config/database');

const jobQueue = require('../services/jobQueue');

const {
  processNextJob
} = require('./jobWorker');

const {
  monitorVideo
} = require('./videoStatusMonitor');

const {
  monitorRender
} = require('./renderStatusMonitor');

const {
  withLock
} = require('../services/workerLock');

const MAX_ACTIVE_JOBS = 100;

function parseJob(record) {
  return jobQueue.formatJob(record);
}

async function getActiveJobs(jobType) {
  if (!['video', 'render'].includes(jobType)) {
    throw new Error('Unsupported monitoring job type.');
  }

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
    maxRecords: MAX_ACTIVE_JOBS
  }).firstPage();

  return records.map(parseJob);
}

async function monitorActiveVideos() {
  const jobs = await getActiveJobs('video');
  const results = [];

  for (const job of jobs) {
    try {
      const result = await monitorVideo(job);

      results.push({
        jobId: job.id,
        success: true,
        result
      });
    } catch (error) {
      results.push({
        jobId: job.id,
        success: false,
        error: error.message
      });
    }
  }

  return {
    checked: jobs.length,
    results
  };
}

async function monitorActiveRenders() {
  const jobs = await getActiveJobs('render');
  const results = [];

  for (const job of jobs) {
    try {
      const result = await monitorRender(job);

      results.push({
        jobId: job.id,
        success: true,
        result
      });
    } catch (error) {
      results.push({
        jobId: job.id,
        success: false,
        error: error.message
      });
    }
  }

  return {
    checked: jobs.length,
    results
  };
}

async function runWorkerCycle() {
  return withLock(
    'global-worker-scheduler',
    async () => {
      const startedAt = new Date().toISOString();

      const queuedJobResult = await processNextJob();

      let videoResult;
      let renderResult;

      try {
        videoResult = await monitorActiveVideos();
      } catch (error) {
        videoResult = {
          checked: 0,
          error: error.message,
          results: []
        };
      }

      try {
        renderResult = await monitorActiveRenders();
      } catch (error) {
        renderResult = {
          checked: 0,
          error: error.message,
          results: []
        };
      }

      return {
        success: true,
        startedAt,
        completedAt: new Date().toISOString(),
        queuedJob: queuedJobResult,
        videos: videoResult,
        renders: renderResult
      };
    }
  );
}

module.exports = {
  parseJob,
  getActiveJobs,
  monitorActiveVideos,
  monitorActiveRenders,
  runWorkerCycle
};
