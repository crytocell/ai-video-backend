
const { getTable } = require('../config/database');
const { getGpuStatus } = require('../services/gpuManager');

const USERS = 'USERS';
const JOBS = 'GENERATION_JOBS';
const PROVIDERS = 'PROVIDER_CONFIGS';

function getAdminId(req) {
  const id = req.user?.id || req.user?.userId;

  if (!id) {
    const error = new Error('Administrator identity could not be verified.');
    error.statusCode = 401;
    throw error;
  }

  return id;
}

function escapeFormula(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

function formatUser(record) {
  const fields = record.fields || {};

  return {
    id: record.id,
    name: fields.Name || '',
    email: fields.Email || '',
    role: fields.Role || 'User',
    status: fields.Status || 'Active',
    createdAt: fields.CreatedAt || null,
    lastLoginAt: fields.LastLoginAt || null
  };
}

function formatJob(record) {
  const fields = record.fields || {};

  return {
    id: record.id,
    userId: fields.UserId || null,
    projectId: fields.ProjectId || null,
    sceneId: fields.SceneId || null,
    provider: fields.Provider || null,
    model: fields.Model || null,
    prompt: fields.Prompt || '',
    duration: fields.Duration || null,
    status: fields.Status || 'Queued',
    progress: fields.Progress || 0,
    error: fields.Error || null,
    createdAt: fields.CreatedAt || null,
    completedAt: fields.CompletedAt || null
  };
}

// ADMIN DASHBOARD
async function getDashboard(req, res, next) {
  try {
    getAdminId(req);

    const [users, jobs, providers] = await Promise.all([
      getTable(USERS).select({ maxRecords: 1000 }).all(),
      getTable(JOBS).select({ maxRecords: 1000 }).all(),
      getGpuStatus()
    ]);

    const statuses = jobs.map(job =>
      String(job.fields.Status || 'Queued').toLowerCase()
    );

    return res.status(200).json({
      success: true,
      dashboard: {
        totalUsers: users.length,
        totalJobs: jobs.length,
        queuedJobs: statuses.filter(s => s === 'queued').length,
        processingJobs: statuses.filter(s => s === 'processing').length,
        completedJobs: statuses.filter(s => s === 'completed').length,
        failedJobs: statuses.filter(s => s === 'failed').length,
        gpuProviders: providers
      }
    });
  } catch (error) {
    next(error);
  }
}

// LIST USERS
async function getUsers(req, res, next) {
  try {
    getAdminId(req);

    const records = await getTable(USERS)
      .select({
        sort: [{ field: 'CreatedAt', direction: 'desc' }],
        maxRecords: 100
      })
      .all();

    return res.status(200).json({
      success: true,
      count: records.length,
      users: records.map(formatUser)
    });
  } catch (error) {
    next(error);
  }
}

// GET ONE USER
async function getUser(req, res, next) {
  try {
    getAdminId(req);

    const record = await getTable(USERS).find(req.params.userId);

    return res.status(200).json({
      success: true,
      user: formatUser(record)
    });
  } catch (error) {
    next(error);
  }
}

// CHANGE USER STATUS
async function updateUserStatus(req, res, next) {
  try {
    const adminId = getAdminId(req);
    const { userId } = req.params;
    const { status } = req.body || {};

    if (!['Active', 'Suspended'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Status must be Active or Suspended.'
      });
    }

    if (userId === adminId && status === 'Suspended') {
      return res.status(400).json({
        success: false,
        message: 'You cannot suspend your own administrator account.'
      });
    }

    const table = getTable(USERS);
    const existing = await table.find(userId);

    if (existing.fields.Role === 'Admin' && status === 'Suspended') {
      return res.status(403).json({
        success: false,
        message: 'Administrator accounts cannot be suspended through this endpoint.'
      });
    }

    const updated = await table.update(userId, { Status: status });

    return res.status(200).json({
      success: true,
      message: 'User status updated.',
      user: formatUser(updated)
    });
  } catch (error) {
    next(error);
  }
}

// LIST GENERATION JOBS
async function getJobs(req, res, next) {
  try {
    getAdminId(req);

    const requestedStatus = req.query.status;

    const validStatuses = [
      'Queued',
      'Processing',
      'Completed',
      'Failed',
      'Cancelled'
    ];

    if (
      requestedStatus &&
      !validStatuses.includes(requestedStatus)
    ) {
      return res.status(400).json({
        success: false,
        message: 'Invalid job status filter.'
      });
    }

    const options = {
      sort: [{ field: 'CreatedAt', direction: 'desc' }],
      maxRecords: 100
    };

    if (requestedStatus) {
      options.filterByFormula =
        `{Status}='${escapeFormula(requestedStatus)}'`;
    }

    const records = await getTable(JOBS)
      .select(options)
      .all();

    return res.status(200).json({
      success: true,
      count: records.length,
      jobs: records.map(formatJob)
    });
  } catch (error) {
    next(error);
  }
}

// GET ONE GENERATION JOB
async function getJob(req, res, next) {
  try {
    getAdminId(req);

    const record = await getTable(JOBS).find(req.params.jobId);

    return res.status(200).json({
      success: true,
      job: formatJob(record)
    });
  } catch (error) {
    next(error);
  }
}

// GPU PROVIDER STATUS
async function getProviders(req, res, next) {
  try {
    getAdminId(req);

    const [runtimeStatus, configuredRecords] = await Promise.all([
      getGpuStatus(),
      getTable(PROVIDERS).select({ maxRecords: 100 }).all()
    ]);

    const providerConfigs = configuredRecords.map(record => {
      const fields = record.fields || {};

      return {
        id: record.id,
        providerId: fields.ProviderId || '',
        name: fields.ProviderName || '',
        type: fields.ProviderType || '',
        enabled: Boolean(fields.Enabled),
        priority: fields.Priority || null,
        status: fields.Status || 'Unknown',
        lastCheckedAt: fields.LastCheckedAt || null
      };
    });

    return res.status(200).json({
      success: true,
      runtime: runtimeStatus,
      configurations: providerConfigs
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  getDashboard,
  getUsers,
  getUser,
  updateUserStatus,
  getJobs,
  getJob,
  getProviders
};
