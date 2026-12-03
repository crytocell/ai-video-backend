
'use strict';

const env = require('../config/env');

const PROVIDERS = Object.freeze({
  HUGGINGFACE: 'huggingface-ltx',
  LIGHTNING: 'lightning-worker'
});

const HEALTH_TIMEOUT_MS = 10000;

function isConfigured(url) {
  return (
    typeof url === 'string' &&
    url.trim().length > 0
  );
}

function normalizeEndpoint(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function getProviderConfigs() {
  return [
    {
      id: PROVIDERS.HUGGINGFACE,
      name: 'Hugging Face LTX',
      endpoint: env.HF_VIDEO_SPACE_URL,
      enabled: env.HF_GPU_ENABLED === true &&
        isConfigured(env.HF_VIDEO_SPACE_URL),
      priority: 1,
      adapter: 'huggingfaceLtx'
    },
    {
      id: PROVIDERS.LIGHTNING,
      name: 'Lightning Worker',
      endpoint: env.LIGHTNING_WORKER_URL,
      enabled: isConfigured(env.LIGHTNING_WORKER_URL),
      priority: 2,
      adapter: 'lightningWorker'
    }
  ];
}

async function checkProviderHealth(provider) {
  if (!provider.enabled || !isConfigured(provider.endpoint)) {
    return {
      ...provider,
      available: false,
      status: 'disabled'
    };
  }

  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, HEALTH_TIMEOUT_MS);

  try {
    const endpoint = normalizeEndpoint(
      provider.endpoint
    );

    const response = await fetch(
      `${endpoint}/health`,
      {
        method: 'GET',
        signal: controller.signal,
        headers: {
          Accept: 'application/json'
        }
      }
    );

    return {
      ...provider,
      available: response.ok,
      status: response.ok
        ? 'online'
        : 'unavailable'
    };
  } catch (error) {
    return {
      ...provider,
      available: false,
      status: error.name === 'AbortError'
        ? 'timeout'
        : 'offline'
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function getGpuProviders() {
  const configs = getProviderConfigs();

  return Promise.all(
    configs.map(checkProviderHealth)
  );
}

async function selectGpuProvider() {
  const providers = await getGpuProviders();

  const available = providers
    .filter(provider => provider.available)
    .sort((a, b) => a.priority - b.priority);

  if (!available.length) {
    const error = new Error(
      'No video generation workers are currently available. Check provider configuration and worker health.'
    );

    error.statusCode = 503;

    throw error;
  }

  return {
    provider: available[0].id,
    providers
  };
}

async function getGpuStatus() {
  const providers = await getGpuProviders();

  return {
    enabled: providers.some(
      provider => provider.enabled
    ),
    available: providers.some(
      provider => provider.available
    ),
    providers: providers.map(provider => ({
      id: provider.id,
      name: provider.name,
      enabled: provider.enabled,
      available: provider.available,
      status: provider.status,
      priority: provider.priority
    }))
  };
}

module.exports = {
  PROVIDERS,
  getProviderConfigs,
  getGpuProviders,
  selectGpuProvider,
  getGpuStatus
};
