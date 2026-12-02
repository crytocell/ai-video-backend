
// src/config/gpuProviders.js

const cleanUrl = (value) => {
  if (!value) return null;

  try {
    const url = new URL(value);

    if (!['https:', 'http:'].includes(url.protocol)) {
      return null;
    }

    return url.origin;
  } catch {
    return null;
  }
};

const providers = [
  {
    id: 'huggingface',
    name: 'Hugging Face ZeroGPU',
    type: 'gradio-space',
    enabled: process.env.HF_GPU_ENABLED === 'true',
    endpoint: cleanUrl(process.env.HF_SPACE_URL),
    token: process.env.HF_TOKEN || null,
    priority: 1,
    maxConcurrentJobs: 1
  },

  {
    id: 'lightning',
    name: 'Lightning AI',
    type: 'custom-worker',
    enabled: process.env.LIGHTNING_GPU_ENABLED === 'true',
    endpoint: cleanUrl(process.env.LIGHTNING_GPU_URL),
    token: process.env.LIGHTNING_GPU_TOKEN || null,
    priority: 2,
    maxConcurrentJobs: 1
  }
];

function getConfiguredProviders() {
  return providers
    .filter((provider) => (
      provider.enabled &&
      provider.endpoint
    ))
    .sort((a, b) => a.priority - b.priority);
}

function getPublicProviders() {
  return providers.map((provider) => ({
    id: provider.id,
    name: provider.name,
    enabled: provider.enabled,
    configured: Boolean(provider.endpoint),
    priority: provider.priority
  }));
}

module.exports = {
  getConfiguredProviders,
  getPublicProviders
};
