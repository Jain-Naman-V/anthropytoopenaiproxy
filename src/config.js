const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_CONFIG_PATH = path.join(__dirname, '..', 'config', 'default.json');
const CUSTOM_CONFIG_PATH = process.env.LLM_PROXY_CONFIG || path.join(__dirname, '..', 'config', 'custom.json');
const OPENCODE_CONFIG_PATH = process.env.OPENCODE_CONFIG || path.join(os.homedir(), '.config/opencode/opencode.json');

function readJson(filePath) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }
  catch { return {}; }
}

const defaultConfig = readJson(DEFAULT_CONFIG_PATH);
const customConfig = readJson(CUSTOM_CONFIG_PATH);
const openCodeConfig = readJson(OPENCODE_CONFIG_PATH);

function mergeConfig(base, override) {
  const out = { ...base };
  for (const key of Object.keys(override)) {
    if (key === 'providers' || key === 'models' || key === 'aliases') {
      out[key] = { ...(base[key] || {}), ...(override[key] || {}) };
    } else {
      out[key] = override[key];
    }
  }
  return out;
}

let config = mergeConfig(defaultConfig, customConfig);

function reloadConfig() {
  const fresh = readJson(CUSTOM_CONFIG_PATH);
  Object.keys(config).forEach(k => delete config[k]);
  Object.assign(config, mergeConfig(defaultConfig, fresh));
  return config;
}

module.exports = { config, defaultConfig, reloadConfig, customConfigPath: CUSTOM_CONFIG_PATH, openCodeConfig, OPENCODE_CONFIG_PATH };
