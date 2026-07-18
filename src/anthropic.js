const { modelAliases, resolveUpstream, defaultModel } = require('./providers');

function stripCacheControl(value) {
  if (Array.isArray(value)) return value.map(stripCacheControl);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [key, nested] of Object.entries(value)) {
    if (key === 'cache_control') continue;
    out[key] = stripCacheControl(nested);
  }
  return out;
}

function contentToText(content) {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(block => {
      if (typeof block === 'string') return block;
      if (!block || typeof block !== 'object') return '';
      if (typeof block.text === 'string') return block.text;
      if (block.type === 'tool_result') return `[tool_result]\n${contentToText(block.content)}`;
      if (block.type === 'tool_use') return `[tool_use:${block.name || 'tool'}]\n${JSON.stringify(block.input || {})}`;
      return '';
    }).filter(Boolean).join('\n');
  }
  if (typeof content === 'object' && typeof content.text === 'string') return content.text;
  return String(content);
}

function anthropicSystemText(system) {
  if (!system) return '';
  if (typeof system === 'string') return system;
  if (Array.isArray(system)) return system.map(block => contentToText(block)).filter(Boolean).join('\n\n');
  return contentToText(system);
}

function parseJsonObject(value) {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function normalizeBlocks(content) {
  if (!content) return [];
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  if (Array.isArray(content)) return content;
  return [content];
}

function toOpenAITools(tools) {
  if (!Array.isArray(tools)) return undefined;
  const mapped = tools
    .filter(tool => tool && typeof tool === 'object' && tool.name)
    .map(tool => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description || '',
        parameters: tool.input_schema || tool.parameters || { type: 'object', properties: {} },
      },
    }));
  return mapped.length ? mapped : undefined;
}

function toOpenAIToolChoice(choice) {
  if (!choice) return undefined;
  if (choice.type === 'auto') return 'auto';
  if (choice.type === 'any') return 'required';
  if (choice.type === 'none') return 'none';
  if (choice.type === 'tool' && choice.name) {
    return { type: 'function', function: { name: choice.name } };
  }
  return undefined;
}

function anthropicMessagesToOpenAI(cleaned, systemText) {
  const messages = [];
  if (systemText) messages.push({ role: 'system', content: systemText });

  for (const msg of cleaned.messages || []) {
    if (!msg || typeof msg !== 'object') continue;
    if (msg.role === 'system') {
      const text = contentToText(msg.content);
      if (text) messages.push({ role: 'system', content: text });
      continue;
    }

    const blocks = normalizeBlocks(msg.content);

    if (msg.role === 'assistant') {
      const textParts = [];
      const toolCalls = [];

      for (const block of blocks) {
        if (typeof block === 'string') textParts.push(block);
        else if (block?.type === 'text' && typeof block.text === 'string') textParts.push(block.text);
        else if (block?.type === 'tool_use') {
          toolCalls.push({
            id: block.id || `call_${toolCalls.length}_${Date.now()}`,
            type: 'function',
            function: {
              name: block.name,
              arguments: JSON.stringify(block.input || {}),
            },
          });
        }
      }

      const out = { role: 'assistant', content: textParts.filter(Boolean).join('\n') || null };
      if (toolCalls.length) out.tool_calls = toolCalls;
      if (out.content || out.tool_calls) messages.push(out);
      continue;
    }

    const userTextParts = [];
    for (const block of blocks) {
      if (typeof block === 'string') {
        userTextParts.push(block);
      } else if (block?.type === 'text' && typeof block.text === 'string') {
        userTextParts.push(block.text);
      } else if (block?.type === 'tool_result') {
        const toolContent = contentToText(block.content) || (block.is_error ? 'Tool returned an error.' : '');
        messages.push({
          role: 'tool',
          tool_call_id: block.tool_use_id || block.id || 'unknown_tool_call',
          content: toolContent,
        });
      }
    }

    const userText = userTextParts.filter(Boolean).join('\n');
    if (userText) messages.push({ role: 'user', content: userText });
  }

  return messages;
}

function mapStopReason(reason) {
  if (reason === 'length') return 'max_tokens';
  if (reason === 'stop') return 'end_turn';
  if (reason === 'tool_calls') return 'tool_use';
  if (reason === 'content_filter') return 'stop_sequence';
  return reason || 'end_turn';
}

function toOpenAIPayload(payload) {
  const cleaned = stripCacheControl(payload);
  const aliases = modelAliases();
  const model = aliases[cleaned.model] || cleaned.model || defaultModel();
  const upstream = resolveUpstream(model);

  const systemText = anthropicSystemText(cleaned.system);
  const messages = anthropicMessagesToOpenAI(cleaned, systemText);

  const out = {
    model: upstream.upstreamModel,
    messages,
    stream: Boolean(cleaned.stream),
  };

  if (cleaned.max_tokens) out.max_tokens = cleaned.max_tokens;
  if (cleaned.temperature !== undefined) out.temperature = cleaned.temperature;
  if (cleaned.top_p !== undefined) out.top_p = cleaned.top_p;
  if (cleaned.stop_sequences) out.stop = cleaned.stop_sequences;
  const tools = toOpenAITools(cleaned.tools);
  if (tools) out.tools = tools;
  const toolChoice = toOpenAIToolChoice(cleaned.tool_choice);
  if (toolChoice) out.tool_choice = toolChoice;

  return { model, upstream, payload: out };
}

function toAnthropicResponse(openAI, requestedModel) {
  const choice = openAI.choices?.[0] || {};
  const msg = choice.message || {};
  const text = msg.content || msg.reasoning_content || '';
  const content = [];
  if (text) content.push({ type: 'text', text });

  for (const toolCall of msg.tool_calls || []) {
    if (toolCall.type !== 'function') continue;
    content.push({
      type: 'tool_use',
      id: toolCall.id || `call_${content.length}_${Date.now()}`,
      name: toolCall.function?.name || 'tool',
      input: parseJsonObject(toolCall.function?.arguments || '{}'),
    });
  }

  return {
    id: openAI.id || `msg_${Date.now()}`,
    type: 'message',
    role: 'assistant',
    model: requestedModel,
    content: content.length ? content : [{ type: 'text', text: '' }],
    stop_reason: content.some(block => block.type === 'tool_use') ? 'tool_use' : mapStopReason(choice.finish_reason),
    stop_sequence: null,
    usage: {
      input_tokens: openAI.usage?.prompt_tokens || 0,
      output_tokens: openAI.usage?.completion_tokens || 0,
    },
  };
}

module.exports = { toOpenAIPayload, toAnthropicResponse, mapStopReason, anthropicSystemText, contentToText };
