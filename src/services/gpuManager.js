
const {
  getConfiguredProviders,
  getPublicProviders
} = require('../config/gpuProviders');

const HEALTH_TIMEOUT_MS = 10000;

const checkProvider = async (provider) => {
  const startedAt = Date.now();

  try {
    if (!provider.endpoint) {
      return {
        id: provider.id,
        name: provider.name,
        status: 'not_configured',
        responseTimeMs: 0
      };
    }

    const headers = {};

    if (provider.token) {
      headers.Authorization = `Bearer ${provider.token}`;
    }

    const response = await fetch(provider.endpoint, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
      redirect: 'follow'
    });

    let status = 'offline';

    if (response.status === 429 || response.status === 503) {
      status = 'busy';
    } else if (
      response.status === 401 ||
      response.status === 403
    ) {
      status = 'authentication_error';
    } else if (response.ok) {
      status = 'reachable';
    }

    return {
      id: provider.id,
      name: provider.name,
      status,
      reachable: response.ok,
      gpuReady: false,
      httpStatus: response.status,
      responseTimeMs: Date.now() - startedAt,
      message: status === 'reachable'
        ? 'Endpoint responded. GPU capacity has not been verified.'
        : status
    };

  } catch (error) {
    return {
      id: provider.id,
      name: provider.name,
      status: error.name === 'TimeoutError'
        ? 'timeout'
        : 'unreachable',
      reachable: false,
      gpuReady: false,
      error: error.name === 'TimeoutError'
        ? 'Provider health check timed out'
        : 'Provider could not be reached',
      responseTimeMs: Date.now() - startedAt
    };
  }
};

async function getGpuStatus() {
  const configured = getConfiguredProviders();

  const health = await Promise.all(
    configured.map(checkProvider)
  );

  const reachableCount = health.filter(
    item => item.reachable
  ).length;

  return {
    providers: getPublicProviders(),
    health,
    configuredCount: configured.length,
    reachableCount,
    gpuReadyCount: health.filter(
      item => item.gpuReady === true
    ).length,
    checkedAt: new Date().toISOString()
  };
}

async function selectGpuProvider(options = {}) {
  const {
    excludedProviders = []
  } = options;

  const configured = getConfiguredProviders()
    .filter(provider =>
      !excludedProviders.includes(provider.id)
    );

  if (!configured.length) {
    const error = new Error(
      'No eligible GPU providers are configured'
    );

    error.status = 503;
    throw error;
  }

  for (const provider of configured) {
    const health = await checkProvider(provider);

    // Reachability alone does not establish GPU availability.
    // A provider-specific generation adapter must verify
    // actual capacity when submitting a job.

    if (health.status === 'reachable') {
      return {
        provider,
        health,
        capacityVerified: false
      };
    }
  }

  const error = new Error(
    'No configured GPU provider can currently be reached'
  );

  error.status = 503;
  throw error;
}

module.exports = {
  checkProvider,
  getGpuStatus,
  selectGpuProvider
};
