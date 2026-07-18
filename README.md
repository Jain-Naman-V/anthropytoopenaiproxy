# forge-proxy

**Anthropic → OpenAI proxy for Claude Desktop.**  
Run any OpenAI-compatible model through Claude Desktop's Gateway — Mistral, Zenmux, LongCat, Clod, or your own.

```
Claude Desktop        forge-proxy          Upstream API
─────────────        ────────────         ─────────────
 Anthropic format  →  translates to  →   OpenAI format
 POST /v1/messages    POST /v1/chat/completions
```

---

## Quick Start

```bash
# 1. Clone or copy the project
cd ~/forge-proxy

# 2. Set API keys
cp .env.example .env
# Edit .env — add your keys

# 3. Start the proxy
bash scripts/start.sh

# 4. Verify it's running
curl http://127.0.0.1:9876
```

Then configure Claude Desktop:
- **Gateway Base URL:** `http://localhost:9876`
- **Auth scheme:** `x-api-key`
- **API key:** any dummy value (e.g. `dummy`)
- **Model list:** `claude-sonnet`, `claude-haiku`, `claude-opus`

---

## File Structure

```
~forge-proxy/
├── src/
│   ├── proxy.js         # HTTP server + request routing
│   ├── config.js        # Merges default + custom config
│   ├── providers.js     # Provider resolution, API key picking, aliases
│   └── anthropic.js     # Anthropic ↔ OpenAI format converters
├── config/
│   ├── default.json     # Shared config (git-committed)
│   └── custom.json      # Your overrides (git-ignored — secrets-safe)
├── scripts/
│   ├── start.sh         # Start with nohup + PID file
│   ├── stop.sh          # Stop by PID (falls back to port)
│   └── status.sh        # Check status + print model list
├── .env                 # API keys (git-ignored, loaded by start.sh)
├── .env.example         # Key template
├── package.json
└── README.md
```

---

## Adding a Provider

A **provider** is an OpenAI-compatible API. Each needs a **base URL**, **API key**, and list of **model IDs**.

### Method 1: OpenCode auto-import (zero config)

If the provider is already in `~/.config/opencode/opencode.json`, it's imported automatically.  
Built-in providers:

| Provider | Base URL | API key env var | Models |
|----------|----------|----------------|--------|
| `mistral` | `https://api.mistral.ai/v1` | `MISTRAL_API_KEY` | `mistral-small-latest`, `mistral-medium-latest`, `mistral-large-latest` |
| `longcat` | `https://api.longcat.chat/openai` | `LONGCAT_API_KEY` | `LongCat-Flash-Chat`, `LongCat-Flash-Thinking`, `LongCat-Flash-Lite` |
| `clod` | `https://api.clod.io/v1` | `CLOD_API_KEY` | `Trinity Mini`, `DeepSeek V3`, `Kimi K2 Instruct`, etc. |

Just set the env var in `.env` and the provider is ready to use.

### Method 2: Define in config

Add a provider in `config/default.json` (shared) or `config/custom.json` (your private overrides):

```json
{
  "providers": {
    "my-provider": {
      "baseURL": "https://api.my-provider.com/v1",
      "apiKeyEnv": "MY_PROVIDER_API_KEY",
      "models": {
        "my-model-1": {},
        "my-model-2": {}
      }
    }
  }
}
```

| Field | Required | Description |
|-------|----------|-------------|
| `baseURL` | ✅ | OpenAI-compatible API base URL (no trailing `/v1/chat/completions`) |
| `apiKeyEnv` | ⬜ | Env var name containing the API key (e.g. `"MY_PROVIDER_API_KEY"`) |
| `models` | ✅ | Object where each key is a model ID the provider offers |

---

## API Keys

All secrets go in `.env` (never committed to git):

```bash
# Required
MISTRAL_API_KEY=your_mistral_key

# Optional — add as needed
ZENMUX_API_KEY=your_zenmux_key
LONGCAT_API_KEY=your_longcat_key
CLOD_API_KEY=your_clod_key

# Override defaults
LLM_PROXY_DEFAULT_MODEL=claude-sonnet
LLM_PROXY_SMALL_MODEL=claude-haiku
PROXY_PORT=9876
```

The proxy loads `.env` automatically on every `start.sh`.  
Key lookup order (first found wins):
1. `apiKey` / `apiKeys` field in the model config
2. `apiKeyEnv` / `apiKeyEnvs` in the model config
3. `apiKey` / `apiKeys` on the provider
4. `apiKeyEnv` / `apiKeyEnvs` on the provider
5. `{PROVIDER}_API_KEYS` / `{PROVIDER}_API_KEY` env var (e.g. `MISTRAL_API_KEY`)
6. `OPENAI_API_KEY`

Multiple keys (comma-separated) are rotated via round-robin by default.

---

## Adding Models

There are **three ways** a model appears in the proxy's model list and becomes usable.

### Way 1: Auto-imported from OpenCode

Any model under a provider in `~/.config/opencode/opencode.json` appears as `provider/model-id`.  
Example: `mistral/mistral-large-latest`, `longcat/LongCat-Flash-Chat`, `clod/Kimi K2 Instruct`.

Use these IDs in Claude Desktop's model list as-is, e.g. `mistral/mistral-small-latest`.

### Way 2: Defined under a provider in config

Add models to a provider in `default.json` or `custom.json`:

```json
{
  "providers": {
    "zenmux": {
      "baseURL": "https://zenmux.ai/api/v1",
      "apiKeyEnv": "ZENMUX_API_KEY",
      "models": {
        "moonshotai/kimi-k3-free": {},
        "deepseek/deepseek-v4-flash": {},
        "qwen/qwen3.5-flash": {}
      }
    }
  }
}
```

These appear as `zenmux/moonshotai/kimi-k3-free`, `zenmux/deepseek/deepseek-v4-flash`, etc.  
You can use them directly in Claude Desktop.

### Way 3: Claude-named models (RECOMMENDED)

This is the most powerful approach. You create **any name that looks like an Anthropic model** and map it to a specific provider + model. Claude Desktop accepts it because the name looks like `claude-*`.

Define in `config/custom.json`:

```json
{
  "models": {
    "claude-sonnet": {
      "provider": "mistral",
      "upstreamModel": "mistral-large-latest"
    },
    "claude-sonnet-zenkimi3free": {
      "provider": "zenmux",
      "upstreamModel": "moonshotai/kimi-k3-free"
    },
    "claude-haiku-longcat": {
      "provider": "longcat",
      "upstreamModel": "LongCat-Flash-Chat"
    },
    "claude-opus-clod": {
      "provider": "clod",
      "upstreamModel": "Kimi K2 Instruct"
    }
  }
}
```

| Field | Required | Description |
|-------|----------|-------------|
| **key** (`"claude-sonnet-xxx"`) | ✅ | Any name starting with `claude-` or `anthropic/`. This is what you select in Claude Desktop. |
| `provider` | ✅ | Must match a provider ID (from OpenCode, default.json, or custom.json) |
| `upstreamModel` | ✅ | The exact model ID as the upstream provider calls it |
| `baseURL` | ⬜ | Override the provider's base URL for just this model |
| `apiKeyEnv` | ⬜ | Override the API key env var for just this model |

---

## How Model Names Flow

```
Claude Desktop                    forge-proxy                          Upstream API
─────────────                    ────────────                          ─────────────
Selects in UI:                   ┌──────────────────────┐
  "claude-sonnet"  ──────────►   │ config.models lookup │ ──────────►  POST /chat/completions
|                                │ claude-sonnet →      │              model: "mistral-large-latest"
|  Model list:                   │   provider: mistral  │              Authorization: Bearer $MISTRAL_API_KEY
|  ✓ claude-sonnet               │   upstreamModel:     │
|  ✓ claude-haiku                │     mistral-large-   │
|  ✓ claude-sonnet-              │     latest           │
|    zekimi3free                 └──────────────────────┘
|  ✓ mistral/mistral-
|    small-latest       ───►     Falls through to
|                                provider/model split
|                                mistral/mistral-small-latest
|                                → provider=mistral
|                                  model=mistral-small-latest
```

### Rule of thumb

- Use **claude-named models** (Way 3) for Claude Desktop — they pass the Anthropic name check
- Use **provider/model** (Way 1/2) for CLI tools, curl, or code that calls the API directly
- The proxy accepts both — they all route to the right upstream

### Built-in aliases

The proxy auto-aliases these standard Claude model IDs to your `defaultModel` / `smallModel`:

| Sends this | Routes to |
|------------|-----------|
| `claude-sonnet-5` | Your default model |
| `claude-sonnet-4-6` | Your default model |
| `claude-haiku-4-5-20251001` | Your small model |
| `claude-3-5-haiku-20241022` | Your small model |
| `claude-opus-4-8` | Your default model |

This means if an app hardcodes `claude-sonnet-4-6`, the proxy catches it and sends it to whatever `defaultModel` is set to.

---

## Claude Desktop Setup

1. Open Claude Desktop → Settings → Connection
2. Choose **Gateway**
3. Set:
   - **Base URL:** `http://localhost:9876`
   - **Auth scheme:** `x-api-key`
   - **API key:** any value (e.g. `dummy`)
4. In **Model list**, add your preferred names:

| Model ID | Display name | Tier alias | Offer 1M? |
|----------|-------------|------------|-----------|
| `claude-sonnet` | Claude Sonnet (Mistral) | sonnet | off |
| `claude-haiku` | Claude Haiku (Mistral) | haiku | off |
| `claude-opus` | Claude Opus (Mistral) | opus | off |
| `claude-sonnet-zenkimi3free` | Kimi K3 Free (Zenmux) | sonnet | off |

The **Tier alias** tells Claude Desktop which capability level the model stands in for (`haiku`, `sonnet`, `opus`). This affects feature availability (e.g. extended thinking, tool use).

---

## Scripts

```bash
# Start server (loads .env automatically)
bash scripts/start.sh

# Stop server
bash scripts/stop.sh

# Check if running + print model list
bash scripts/status.sh

# View logs
tail -f ~/forge-proxy/proxy.log
```

Or via npm:
```bash
npm start     # same as scripts/start.sh
npm stop      # same as scripts/stop.sh
npm run status
```

---

## Complete Example: Adding Zenmux + Mapping Kimi

**Step 1:** Ensure Zenmux is defined in `config/default.json` or `config/custom.json`:

```json
{
  "providers": {
    "zenmux": {
      "baseURL": "https://zenmux.ai/api/v1",
      "apiKeyEnv": "ZENMUX_API_KEY",
      "models": {
        "moonshotai/kimi-k3-free": {}
      }
    }
  }
}
```

**Step 2:** Add API key to `.env`:

```
ZENMUX_API_KEY=sk-mg-v1-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

**Step 3:** Create a Claude Desktop-friendly name in `config/custom.json`:

```json
{
  "models": {
    "claude-sonnet-zenkimi3free": {
      "provider": "zenmux",
      "upstreamModel": "moonshotai/kimi-k3-free"
    }
  }
}
```

**Step 4:** Restart and verify:

```bash
bash scripts/stop.sh && bash scripts/start.sh
curl -sS http://127.0.0.1:9876/v1/models | python3 -m json.tool
```

You'll see both `zenmux/moonshotai/kimi-k3-free` (direct access) and `claude-sonnet-zenkimi3free` (Claude Desktop name) in the list.

---

## Making It Public (GitHub)

```bash
cd ~/forge-proxy
git init
git add .
git commit -m "forge-proxy: Anthropic→OpenAI multi-provider proxy"

# Create a repo on GitHub, then:
git remote add origin git@github.com:YOUR_USER/forge-proxy.git
git push -u origin main
```

**What's committed:** `src/`, `config/default.json`, `scripts/`, `package.json`, `.env.example`, `.gitignore`, `README.md`  
**What's NOT committed:** `.env`, `config/custom.json` (your API keys and overrides stay private)

Anyone who clones just needs:
```bash
cp .env.example .env    # add their API keys
npm start               # runs on :9876
```

---

## Troubleshooting

| Symptom | Cause | Fix |
|---------|-------|-----|
| `No base URL for model` | Provider not found in config | Check provider ID spelling and OpenCode config path |
| `No API key for provider` | Missing env var | Add `{PROVIDER}_API_KEY` to `.env` |
| `HTTP 403` from upstream | API key is read-only (Zenmux common) | Top up account or use a different provider |
| `HTTP 401` from upstream | API key wrong or expired | Check the key in `.env` |
| Model not found in UI | Claude Desktop model name check | Rename to `claude-*` or `anthropic/claude-*` format |
| Proxy won't start | Port in use | Run `lsof -ti:9876` to find the process, then `bash scripts/stop.sh` |
| Model list empty in Claude Desktop | Discovery failed | Manually add model IDs in the Model list field |
