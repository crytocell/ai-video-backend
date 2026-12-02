
// src/services/gpuManager.js

const {
  getConfiguredProviders,
  getPublicProviders
} = require('../config/gpuProviders');

const checkProvider = async (provider) => {
  const startedAt = Date.now();

  try {
    const headers = {};

    if (provider.token) {
      headers.Authorization = `Bearer ${provider.token}`;
    }

    const response = await fetch(provider.endpoint, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(10000),
      redirect: 'follow'
    });

    let status = 'offline';

    if (response.ok) {
      status = 'online';
    } else if (
      response.status === 429 ||
      response.status === 503
    ) {
      status = 'busy';
    } else if (
      response.status === 401 ||
      response.status === 403
    ) {
      status = 'authentication_error';
    }

    return {
      id: provider.id,
      name: provider.name,
      status,
      httpStatus: response.status,
      responseTimeMs: Date.now() - startedAt
    };
  } catch (error) {
    return {
      id: provider.id,
      name: provider.name,
      status: 'unreachable',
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

  return {
    providers: getPublicProviders(),
    health,
    availableCount: health.filter(
      (item) => item.status === 'online'
    ).length,
    checkedAt: new Date().toISOString()
  };
}

async function selectGpuProvider() {
  const configured = getConfiguredProviders();

  for (const provider of configured) {
    const health = await checkProvider(provider);

    if (health.status === 'online') {
      return {
        provider,
        health
      };
    }
  }

  const error = new Error(
    'No configured GPU provider is currently available'
  );

  error.status = 503;
  throw error;
}

module.exports = {
  getGpuStatus,
  selectGpuProvider
};
