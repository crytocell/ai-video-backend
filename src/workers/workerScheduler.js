
'use strict';

const { getTable, TABLES } = require('../config/database');

const {
  processNextJob
} = require('./jobWorker');

const {
  monitorRender
} = require('./renderStatusMonitor');

const {
  monitorVideo
} = require('./videoStatusMonitor');

const {
  withLock
} = require('../services/workerLock');

const POLL_LIMIT = 50;

function parseJob(record) {
  const fields = record.fields || {};

  let outputPayload = {};
  let inputPayload = {};

  try {
    outputPayload = fields.OutputPayload
      ? JSON.parse(fields.OutputPayload)
      : {};
  } catch (_) {
    outputPayload = {};
  }

  try {
    inputPayload = fields.InputPayload
      ? JSON.parse(fields.InputPayload)
      : {};
  } catch (_) {
    inputPayload = {};
  }

  return {
    id: record.id,
    userId: fields.UserId,
    projectId: fields.ProjectId,
    sceneId: fields.SceneId,
    jobType: fields.JobType,
    provider: fields.Provider,
    providerTaskId: fields.ProviderTaskId,
    model: fields.Model,
    status: fields.Status,
    progress: Number(fields.Progress) || 0,
    duration: Number(fields.Duration) || inputPayload.duration || null,
    inputPayload,
    outputPayload,
    error: fields.Error,
    createdAt: fields.CreatedAt
  };
}

async function getActiveJobs(jobType) {
  const table = getTable(TABLES.GENERATION_JOBS);

  const formula = jobType
    ? `AND({Status}='Processing',{JobType}='${jobType}',{ProviderTaskId}!='')`
    : `AND({Status}='Processing',{ProviderTaskId}!='')`;

  const records = await table.select({
    filterByFormula: formula,
    maxRecords: POLL_LIMIT,
    sort: [
      {
        field: 'CreatedAt',
        direction: 'asc'
      }
    ]
  }).firstPage();

  return records.map(parseJob);
}

async function monitorActiveVideos() {
  const jobs = await getActiveJobs('video');

  const results = [];

  for (const job of jobs) {
    try {
      results.push({
        jobId: job.id,
        result: await monitorVideo(job)
      });
    } catch (error) {
      console.error(
        `Video monitoring failed for ${job.id}:`,
        error.message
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

async function monitorActiveRenders() {
  const jobs = await getActiveJobs('render');

  const results = [];

  for (const job of jobs) {
    try {
      results.push({
        jobId: job.id,
        result: await monitorRender(job)
      });
    } catch (error) {
      console.error(
        `Render monitoring failed for ${job.id}:`,
        error.message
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

async function runWorkerCycle() {
  return withLock('global-worker-scheduler', async () => {
    let queuedJob = null;
    let videoResults = [];
    let renderResults = [];

    try {
      queuedJob = await processNextJob();
    } catch (error) {
      console.error('Queued job processing failed:', error.message);
    }

    try {
      videoResults = await monitorActiveVideos();
    } catch (error) {
      console.error('Video monitoring cycle failed:', error.message);
    }

    try {
      renderResults = await monitorActiveRenders();
    } catch (error) {
      console.error('Render monitoring cycle failed:', error.message);
    }

    return {
      success: true,
      queuedJob,
      videoResults,
      renderResults,
      completedAt: new Date().toISOString()
    };
  });
}

module.exports = {
  parseJob,
  getActiveJobs,
  monitorActiveVideos,
  monitorActiveRenders,
  runWorkerCycle
};
