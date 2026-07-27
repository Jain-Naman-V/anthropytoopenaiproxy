const { config, openCodeConfig } = require('./config');

const keyIndexes = new Map();

function providerEnvName(provider) {
  return String(provider || '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
}

function asArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function envCsv(name) {
  return (process.env[name] || '').split(',').map(v => v.trim()).filter(Boolean);
}

function envValues(names) {
  return asArray(names).flatMap(name => envCsv(name)).filter(Boolean);
}

function defaultModel() {
  return process.env.OPENAI_MODEL
    || process.env.LLM_PROXY_DEFAULT_MODEL
    || config.defaultModel
    || openCodeConfig.model
    || null;
}

function smallModel() {
  return process.env.OPENAI_SMALL_MODEL
    || process.env.LLM_PROXY_SMALL_MODEL
    || config.smallModel
    || openCodeConfig.small_model
    || defaultModel();
}

function configuredProviders() {
  const rawProviders = config.providers || {};
  const providers = { ...rawProviders };

  for (const id of Object.keys(providers)) {
    if (providers[id]?._exclude || providers[id]?._deleted) {
      delete providers[id];
    }
  }

  if (config.includeOpenCode !== false) {
    for (const [providerId, provider] of Object.entries(openCodeConfig.provider || {})) {
      if (providers[providerId]) continue;
      if (rawProviders[providerId]?._exclude || rawProviders[providerId]?._deleted) continue;
      providers[providerId] = {
        baseURL: provider.options?.baseURL,
        apiKeyEnv: `${providerEnvName(providerId)}_API_KEY`,
        models: Object.fromEntries(Object.keys(provider.models || {}).map(modelId => [modelId, {}])),
      };
    }
  }

  return providers;
}

function isModelDeleted(modelId) {
  const entry = config.models?.[modelId];
  return entry && (entry._delete || entry._deleted);
}

function activeModelEntry(modelId) {
  if (isModelDeleted(modelId)) return null;
  return config.models?.[modelId] || null;
}

function configuredModels() {
  const ids = new Set([defaultModel(), smallModel()].filter(m => !isModelDeleted(m)));
  const providers = configuredProviders();

  for (const [providerId, provider] of Object.entries(providers)) {
    for (const modelId of Object.keys(provider.models || {})) {
      ids.add(`${providerId}/${modelId}`);
    }
  }

  for (const modelId of Object.keys(config.models || {})) {
    const entry = activeModelEntry(modelId);
    if (entry) ids.add(modelId);
  }

  return [...ids].filter(Boolean);
}

function resolveApiKeys(providerId, provider, modelConfig) {
  const envPrefix = providerEnvName(providerId);
  return [
    ...envValues(modelConfig.apiKeyEnv),
    ...envValues(modelConfig.apiKeyEnvs),
    ...asArray(modelConfig.apiKey),
    ...asArray(modelConfig.apiKeys),
    ...envValues(provider.apiKeyEnv),
    ...envValues(provider.apiKeyEnvs),
    ...envCsv(`${envPrefix}_API_KEYS`),
    ...envCsv(`${envPrefix}_API_KEY`),
    ...asArray(provider.apiKey),
    ...asArray(provider.apiKeys),
    ...envCsv('OPENAI_API_KEY'),
  ].filter(Boolean);
}

function pickApiKey(providerId, upstreamModel, keys) {
  if (!keys.length) return '';
  const key = `${providerId}:${upstreamModel}`;
  if ((config.keyStrategy || 'round_robin') === 'first') return keys[0];
  const next = keyIndexes.get(key) || 0;
  keyIndexes.set(key, next + 1);
  return keys[next % keys.length];
}

function resolveUpstream(model) {
  const requestedModel = model || defaultModel();

  const direct = activeModelEntry(requestedModel);
  if (direct) {
    const providerId = direct.provider || 'openai';
    const provider = configuredProviders()[providerId] || {};
    const apiKeys = resolveApiKeys(providerId, provider, direct);
    const upstreamModel = direct.upstreamModel || direct.model || requestedModel;
    const baseURL = direct.baseURL || provider.baseURL || provider.options?.baseURL
      || process.env.OPENAI_BASE_URL || process.env.OPENAI_API_BASE || '';
    return {
      requestedModel, providerId, upstreamModel,
      baseURL: String(baseURL).replace(/\/+$/, ''),
      apiKey: pickApiKey(providerId, upstreamModel, apiKeys),
      apiKeyCount: apiKeys.length,
      type: provider.type || 'openai',
    };
  }

  const [providerId, ...modelParts] = String(requestedModel).split('/');
  const providers = configuredProviders();
  const provider = modelParts.length ? providers[providerId] : {};
  const upstreamModel = modelParts.length ? modelParts.join('/') : requestedModel;
  const modelConfig = provider?.models?.[upstreamModel] || {};

  const baseURL =
    process.env[`${providerEnvName(providerId)}_BASE_URL`]
    || modelConfig.baseURL
    || provider?.baseURL
    || provider?.options?.baseURL
    || process.env.OPENAI_BASE_URL
    || process.env.OPENAI_API_BASE
    || '';

  const apiKeys = resolveApiKeys(providerId, provider || {}, modelConfig);

  return {
    requestedModel, providerId, upstreamModel,
    baseURL: String(baseURL).replace(/\/+$/, ''),
    apiKey: pickApiKey(providerId, upstreamModel, apiKeys),
    apiKeyCount: apiKeys.length,
    type: provider?.type || 'openai',
  };
}

function modelAliases() {
  return {
    'claude-sonnet-5': defaultModel(),
    'claude-sonnet-4-6': defaultModel(),
    'claude-sonnet-4-6-thinking': defaultModel(),
    'claude-haiku-4-5-20251001': smallModel(),
    'claude-3-5-haiku-20241022': smallModel(),
    'claude-fable-5': defaultModel(),
    'claude-opus-4-8': defaultModel(),
    'claude-opus-4-6': defaultModel(),
    'claude-sonnet-4-20250514': defaultModel(),
    ...(config.aliases || {}),
  };
}

module.exports = {
  configuredModels, configuredProviders, resolveUpstream,
  modelAliases, defaultModel, smallModel, providerEnvName,
};
