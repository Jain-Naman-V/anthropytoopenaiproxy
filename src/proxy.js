const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { config, reloadConfig, customConfigPath } = require('./config');
const { configuredModels, resolveUpstream, modelAliases, defaultModel, smallModel, providerEnvName, configuredProviders } = require('./providers');
const { toOpenAIPayload, toAnthropicResponse } = require('./anthropic');

const PROXY_PORT = Number(process.env.PROXY_PORT || 9876);
const ADMIN_HTML_PATH = path.join(__dirname, '..', 'public', 'admin.html');
const ENV_PATH = path.join(__dirname, '..', '.env');
const CUSTOM_JSON_PATH = customConfigPath;

function readJson(filePath) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }
  catch { return {}; }
}

function anthropicError(res, status, message, type = 'api_error') {
  const body = Buffer.from(JSON.stringify({ type: 'error', error: { type, message: String(message) } }));
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': body.length });
  res.end(body);
}

function scrubHeaders(headers) {
  const out = { ...headers };
  delete out.host;
  delete out['content-length'];
  delete out['anthropic-version'];
  delete out['anthropic-beta'];
  delete out['x-api-key'];
  delete out.authorization;
  delete out.Authorization;
  return out;
}

function sendModels(res) {
  const now = Math.floor(Date.now() / 1000);
  const body = Buffer.from(JSON.stringify({
    object: 'list',
    data: configuredModels().map(id => ({
      id, object: 'model', created: now,
      owned_by: 'multi-provider-openai-compatible',
    })),
  }));
  res.writeHead(200, { 'content-type': 'application/json', 'content-length': body.length });
  res.end(body);
}

function sendCountTokens(res, body) {
  let payload = {};
  try { payload = JSON.parse(body || '{}'); } catch {}
  const { anthropicSystemText } = require('./anthropic');
  const { contentToText } = require('./anthropic');
  const systemText = anthropicSystemText(payload.system);
  const messageText = (payload.messages || []).map(msg => contentToText(msg.content)).join('\n');
  const inputTokens = Math.max(1, Math.ceil((systemText.length + messageText.length) / 4));
  const out = Buffer.from(JSON.stringify({ input_tokens: inputTokens }));
  res.writeHead(200, { 'content-type': 'application/json', 'content-length': out.length });
  res.end(out);
}

function writeSSE(res, event, data) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function streamOpenAIToAnthropic(upstreamRes, clientRes, requestedModel) {
  clientRes.writeHead(upstreamRes.statusCode, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });

  const messageId = `msg_${Date.now()}`;
  writeSSE(clientRes, 'message_start', {
    type: 'message', id: messageId, role: 'assistant',
    model: requestedModel, content: [], stop_reason: null,
    stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 },
  });
  writeSSE(clientRes, 'content_block_start', {
    type: 'content_block_start', index: 0,
    content_block: { type: 'text', text: '' },
  });

  let buffer = '';
  let stopReason = 'end_turn';
  const streamedToolCalls = new Map();

  upstreamRes.on('data', chunk => {
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || !line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') continue;

      try {
        const event = JSON.parse(data);
        const choice = event.choices?.[0] || {};
        const delta = choice.delta || {};
        const text = delta.content || delta.reasoning_content || '';
        if (choice.finish_reason) stopReason = require('./anthropic').mapStopReason(choice.finish_reason);
        for (const toolCall of delta.tool_calls || []) {
          const index = toolCall.index || 0;
          const current = streamedToolCalls.get(index) || {
            id: toolCall.id || `call_${index}_${Date.now()}`,
            name: '',
            arguments: '',
          };
          if (toolCall.id) current.id = toolCall.id;
          if (toolCall.function?.name) current.name += toolCall.function.name;
          if (toolCall.function?.arguments) current.arguments += toolCall.function.arguments;
          streamedToolCalls.set(index, current);
        }
        if (text) {
          writeSSE(clientRes, 'content_block_delta', {
            type: 'content_block_delta', index: 0,
            delta: { type: 'text_delta', text },
          });
        }
      } catch {}
    }
  });

  upstreamRes.on('end', () => {
    writeSSE(clientRes, 'content_block_stop', { type: 'content_block_stop', index: 0 });
    let nextIndex = 1;
    for (const toolCall of [...streamedToolCalls.entries()].sort(([a], [b]) => a - b).map(([, v]) => v)) {
      writeSSE(clientRes, 'content_block_start', {
        type: 'content_block_start',
        index: nextIndex,
        content_block: {
          type: 'tool_use',
          id: toolCall.id,
          name: toolCall.name || 'tool',
          input: {},
        },
      });
      writeSSE(clientRes, 'content_block_delta', {
        type: 'content_block_delta',
        index: nextIndex,
        delta: {
          type: 'input_json_delta',
          partial_json: toolCall.arguments || '{}',
        },
      });
      writeSSE(clientRes, 'content_block_stop', { type: 'content_block_stop', index: nextIndex });
      nextIndex += 1;
    }
    if (streamedToolCalls.size) stopReason = 'tool_use';
    writeSSE(clientRes, 'message_delta', {
      type: 'message_delta',
      delta: { stop_reason: stopReason, stop_sequence: null },
      usage: { output_tokens: 0 },
    });
    writeSSE(clientRes, 'message_stop', { type: 'message_stop' });
    clientRes.end();
  });
}

function callAnthropicNative(res, body, requestedModel, upstream) {
  let payload;
  try { payload = JSON.parse(body); }
  catch { return anthropicError(res, 400, 'Invalid JSON', 'invalid_request_error'); }

  payload.model = upstream.upstreamModel;
  const out = JSON.stringify(payload);

  const base = upstream.baseURL.replace(/\/+$/, '');
  const apiBase = base.endsWith('/v1') ? base : `${base}/v1`;
  const url = new URL(`${apiBase}/messages`);
  const transport = url.protocol === 'http:' ? http : https;

  const headers = {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(out),
    'x-api-key': upstream.apiKey,
    'anthropic-version': '2023-06-01',
    'accept-encoding': 'identity',
  };

  console.log('\n=== ANTHROPIC-NATIVE REQUEST ===');
  console.log('  model:', requestedModel, '→', upstream.upstreamModel);
  console.log('  endpoint:', `${url.host}${url.pathname}`);

  const req = transport.request({
    hostname: url.hostname,
    port: url.port || (url.protocol === 'http:' ? 80 : 443),
    path: `${url.pathname}${url.search}`,
    method: 'POST',
    headers,
  }, upstreamRes => {
    if (payload.stream && upstreamRes.statusCode < 400) {
      res.writeHead(upstreamRes.statusCode, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      upstreamRes.pipe(res);
      return;
    }

    const chunks = [];
    upstreamRes.on('data', c => chunks.push(c));
    upstreamRes.on('end', () => {
      const buf = Buffer.concat(chunks);
      if (upstreamRes.statusCode >= 400) {
        res.writeHead(upstreamRes.statusCode, { 'content-type': 'application/json', 'content-length': buf.length });
        return res.end(buf);
      }
      res.writeHead(upstreamRes.statusCode, {
        'content-type': 'application/json',
        'content-length': buf.length,
      });
      res.end(buf);
    });
  });

  req.on('error', e => anthropicError(res, 502, e.message));
  req.write(out);
  req.end();
}

function callOpenAICompatible(req, res, body) {
  let anthropicPayload;
  try { anthropicPayload = JSON.parse(body || '{}'); }
  catch { return anthropicError(res, 400, 'Invalid JSON request body', 'invalid_request_error'); }

  const { model: requestedModel, upstream, payload } = toOpenAIPayload(anthropicPayload);

  if (upstream.type === 'anthropic') {
    return callAnthropicNative(res, body, requestedModel, upstream);
  }

  if (!upstream.baseURL) {
    return anthropicError(res, 400,
      `No base URL for model "${requestedModel}". Add a provider or model config, or set ${providerEnvName(upstream.providerId)}_BASE_URL.`,
      'invalid_request_error');
  }
  if (!upstream.apiKey) {
    return anthropicError(res, 401,
      `No API key for provider "${upstream.providerId}". Set ${providerEnvName(upstream.providerId)}_API_KEY.`,
      'authentication_error');
  }

  const url = new URL(`${upstream.baseURL}/chat/completions`);
  const out = JSON.stringify({ ...payload, model: upstream.upstreamModel });
  const transport = url.protocol === 'http:' ? http : https;

  console.log('\n=== REQUEST ===');
  console.log('  model:', anthropicPayload.model);
  console.log('  routed to:', upstream.providerId + '/' + upstream.upstreamModel);
  console.log('  endpoint:', `${url.host}${url.pathname}`);

  const proxy = transport.request({
    hostname: url.hostname,
    port: url.port || (url.protocol === 'http:' ? 80 : 443),
    path: `${url.pathname}${url.search}`,
    method: 'POST',
    headers: {
      ...scrubHeaders(req.headers),
      host: url.host,
      authorization: `Bearer ${upstream.apiKey}`,
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(out),
      'accept-encoding': 'identity',
    },
  }, upstreamRes => {
    if (payload.stream && upstreamRes.statusCode < 400) {
      return streamOpenAIToAnthropic(upstreamRes, res, requestedModel);
    }

    const chunks = [];
    upstreamRes.on('data', c => chunks.push(c));
    upstreamRes.on('end', () => {
      const buf = Buffer.concat(chunks);
      if (upstreamRes.statusCode >= 400) {
        return anthropicError(res, upstreamRes.statusCode, buf.toString().slice(0, 4000));
      }
      try {
        const openAI = JSON.parse(buf.toString());
        const response = Buffer.from(JSON.stringify(toAnthropicResponse(openAI, requestedModel)));
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': response.length });
        res.end(response);
      } catch {
        anthropicError(res, 502, `Bad upstream response: ${buf.toString().slice(0, 1000)}`);
      }
    });
  });

  proxy.on('error', e => anthropicError(res, 502, e.message));
  proxy.write(out);
  proxy.end();
}

function jsonResponse(res, status, data) {
  const body = Buffer.from(JSON.stringify(data));
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': body.length });
  res.end(body);
}

function serveAdmin(res) {
  try {
    const html = fs.readFileSync(ADMIN_HTML_PATH, 'utf8');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
  } catch {
    anthropicError(res, 404, 'Admin page not found');
  }
}

function getConfigApi(res) {
  const customRaw = readJson(CUSTOM_JSON_PATH);
  const { defaultConfig } = require('./config');
  const providers = configuredProviders();

  const allProviders = {};
  for (const [id, p] of Object.entries(providers)) {
    const inCustom = !!customRaw.providers?.[id] && !customRaw.providers?.[id]._exclude;
    const inDefault = !inCustom && !!defaultConfig.providers?.[id];
    const isOpenCode = !inCustom && !inDefault;
    allProviders[id] = {
      baseURL: p.baseURL,
      apiKeyEnv: p.apiKeyEnv,
      models: p.models,
      type: p.type || 'openai',
      _origin: isOpenCode ? 'opencode' : (inDefault ? 'default' : 'custom'),
    };
  }

  const { config: mergedConfig } = require('./config');
  const mergedModels = Object.fromEntries(
    Object.entries({ ...(mergedConfig.models || {}), ...(customRaw.models || {}) })
      .filter(([_, v]) => !v._delete && !v._deleted)
  );

  const env = fs.readFileSync(ENV_PATH, 'utf8');
  const envVars = {};
  for (const line of env.split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.+)/);
    if (m) envVars[m[1]] = m[2].trim();
  }
  const hasKeys = {};
  for (const [id, p] of Object.entries(configuredProviders())) {
    const envName = p.apiKeyEnv || `${providerEnvName(id)}_API_KEY`;
    hasKeys[id] = !!envVars[envName];
  }

  jsonResponse(res, 200, {
    config: customRaw,
    allProviders,
    mergedModels,
    hasKeys,
    defaultModel: defaultModel(),
    smallModel: smallModel(),
  });
}

function putConfigApi(res, body) {
  let data;
  try { data = JSON.parse(body || '{}'); } catch { return anthropicError(res, 400, 'Invalid JSON'); }
  const newConfig = data.config || {};

  // Write config file
  try {
    fs.writeFileSync(CUSTOM_JSON_PATH, JSON.stringify(newConfig, null, 2) + '\n', 'utf8');
  } catch (e) { return anthropicError(res, 500, 'Failed to write config: ' + e.message); }

  // Write API keys to .env
  const envKeys = data.envKeys || {};
  try {
    const existing = fs.readFileSync(ENV_PATH, 'utf8');
    const lines = existing.split('\n');
    const seen = new Set();
    const outLines = [];
    for (const line of lines) {
      const match = line.match(/^([A-Z_]+)=/);
      if (match && envKeys[match[1]] !== undefined) {
        outLines.push(`${match[1]}=${envKeys[match[1]]}`);
        seen.add(match[1]);
      } else {
        outLines.push(line);
        if (match) seen.add(match[1]);
      }
    }
    for (const [key, val] of Object.entries(envKeys)) {
      if (!seen.has(key)) outLines.push(`${key}=${val}`);
    }
    fs.writeFileSync(ENV_PATH, outLines.join('\n'), 'utf8');
    // update process.env so the running proxy picks it up immediately
    for (const [key, val] of Object.entries(envKeys)) {
      if (val) process.env[key] = val;
    }
  } catch (e) {
    console.log('Warning: could not update .env:', e.message);
  }

  // reload in-memory config without restart
  reloadConfig();

  // rebuild hasKeys for the response
  const env = fs.readFileSync(ENV_PATH, 'utf8');
  const envVars = {};
  for (const line of env.split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.+)/);
    if (m) envVars[m[1]] = m[2].trim();
  }
  const hasKeys = {};
  for (const [id, p] of Object.entries(configuredProviders())) {
    const envName = p.apiKeyEnv || `${providerEnvName(id)}_API_KEY`;
    hasKeys[id] = !!envVars[envName];
  }

  jsonResponse(res, 200, { ok: true, message: 'Config saved and applied live', hasKeys });
}

function testProviderApi(res, body) {
  let data;
  try { data = JSON.parse(body || '{}'); } catch { return anthropicError(res, 400, 'Invalid JSON'); }
  const { baseURL, apiKey } = data;
  if (!baseURL) return anthropicError(res, 400, 'baseURL required');

  const url = new URL(baseURL.replace(/\/+$/, '') + '/models');
  const transport = url.protocol === 'http:' ? http : https;
  const req = transport.request({
    hostname: url.hostname, port: url.port || (url.protocol === 'http:' ? 80 : 443),
    path: url.pathname, method: 'GET',
    headers: {
      ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      'accept-encoding': 'identity',
    },
  }, upstreamRes => {
    const chunks = [];
    upstreamRes.on('data', c => chunks.push(c));
    upstreamRes.on('end', () => {
      const buf = Buffer.concat(chunks);
      let modelsList = [];
      try {
        const parsed = JSON.parse(buf.toString());
        modelsList = (parsed.data || parsed.models || []).map(m => typeof m === 'string' ? m : (m.id || m.name || '')).filter(Boolean);
      } catch {}
      const statusText = upstreamRes.statusCode < 400 ? 'connected' : `${upstreamRes.statusCode} ${buf.toString().slice(0, 200)}`;
      res.writeHead(upstreamRes.statusCode < 400 ? 200 : upstreamRes.statusCode, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        status: statusText,
        models: upstreamRes.statusCode < 400 ? `${modelsList.length} models found` : 'error',
        modelsList,
      }));
    });
  });
  req.on('error', e => {
    res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  });
  req.end();
}

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => body += c);
  req.on('end', () => {
    const pathname = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname.replace(/\/+$/, '');

    if (req.method === 'GET' && pathname === '/admin') return serveAdmin(res);
    if (req.method === 'GET' && pathname === '/api/config') return getConfigApi(res);
    if (req.method === 'PUT' && pathname === '/api/config') return putConfigApi(res, body);
    if (req.method === 'POST' && pathname === '/api/test-provider') return testProviderApi(res, body);
    if ((req.method === 'GET' || req.method === 'POST') && pathname.endsWith('/models')) return sendModels(res);
    if (req.method === 'POST' && pathname.endsWith('/messages/count_tokens')) return sendCountTokens(res, body);
    if (req.method === 'POST' && pathname.endsWith('/messages')) return callOpenAICompatible(req, res, body);
    if ((req.method === 'GET' || req.method === 'HEAD') && (pathname === '' || pathname === '/')) {
      const ok = Buffer.from(JSON.stringify({
        ok: true, proxy: 'forge-proxy',
        config: customConfigPath,
        models: configuredModels(),
      }));
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': ok.length });
      return res.end(ok);
    }

    anthropicError(res, 404, `Not found: ${req.method} ${pathname}`, 'not_found_error');
  });
});

server.listen(PROXY_PORT, () => {
  console.log(`\n  forge-proxy running on http://127.0.0.1:${PROXY_PORT}`);
  console.log(`  config: ${customConfigPath}`);
  console.log(`  default model: ${defaultModel()}`);
  console.log(`  models: ${configuredModels().join(', ')}\n`);
});
