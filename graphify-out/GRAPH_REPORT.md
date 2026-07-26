# Graph Report - anthropytoopenaiproxy  (2026-07-21)

## Corpus Check
- 10 files · ~7,068 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 104 nodes · 171 edges · 9 communities (6 shown, 3 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `473c6926`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- [[_COMMUNITY_Community 0|Community 0]]
- [[_COMMUNITY_Community 1|Community 1]]
- [[_COMMUNITY_Community 2|Community 2]]
- [[_COMMUNITY_Community 3|Community 3]]
- [[_COMMUNITY_Community 4|Community 4]]
- [[_COMMUNITY_Community 5|Community 5]]
- [[_COMMUNITY_Community 6|Community 6]]
- [[_COMMUNITY_Community 7|Community 7]]
- [[_COMMUNITY_Community 8|Community 8]]

## God Nodes (most connected - your core abstractions)
1. `forge-proxy` - 12 edges
2. `toOpenAIPayload()` - 11 edges
3. `resolveUpstream()` - 10 edges
4. `defaultModel()` - 9 edges
5. `providerEnvName()` - 8 edges
6. `configuredProviders()` - 7 edges
7. `configuredModels()` - 7 edges
8. `getConfigApi()` - 7 edges
9. `smallModel()` - 6 edges
10. `resolveApiKeys()` - 6 edges

## Surprising Connections (you probably didn't know these)
- `toOpenAIPayload()` --calls--> `defaultModel()`  [EXTRACTED]
  src/anthropic.js → src/providers.js
- `toOpenAIPayload()` --calls--> `modelAliases()`  [EXTRACTED]
  src/anthropic.js → src/providers.js
- `toOpenAIPayload()` --calls--> `resolveUpstream()`  [EXTRACTED]
  src/anthropic.js → src/providers.js
- `callOpenAICompatible()` --calls--> `toOpenAIPayload()`  [EXTRACTED]
  src/proxy.js → src/anthropic.js
- `putConfigApi()` --calls--> `reloadConfig()`  [EXTRACTED]
  src/proxy.js → src/config.js

## Import Cycles
- None detected.

## Communities (9 total, 3 thin omitted)

### Community 0 - "Community 0"
Cohesion: 0.20
Nodes (21): activeModelEntry(), asArray(), { config, openCodeConfig }, configuredModels(), configuredProviders(), defaultModel(), envCsv(), envValues() (+13 more)

### Community 1 - "Community 1"
Cohesion: 0.10
Nodes (19): Adding a Provider, Adding Models, API Keys, Built-in aliases, Claude Desktop Setup, Complete Example: Adding Zenmux + Mapping Kimi, File Structure, forge-proxy (+11 more)

### Community 2 - "Community 2"
Cohesion: 0.13
Nodes (18): ADMIN_HTML_PATH, anthropicError(), callOpenAICompatible(), { config, reloadConfig, customConfigPath }, { configuredModels, resolveUpstream, modelAliases, defaultModel, smallModel, providerEnvName, configuredProviders }, ENV_PATH, fs, http (+10 more)

### Community 3 - "Community 3"
Cohesion: 0.25
Nodes (13): anthropicMessagesToOpenAI(), anthropicSystemText(), contentToText(), mapStopReason(), { modelAliases, resolveUpstream, defaultModel }, normalizeBlocks(), parseJsonObject(), stripCacheControl() (+5 more)

### Community 4 - "Community 4"
Cohesion: 0.20
Nodes (11): config, customConfig, DEFAULT_CONFIG_PATH, defaultConfig, fs, mergeConfig(), openCodeConfig, os (+3 more)

### Community 5 - "Community 5"
Cohesion: 0.18
Nodes (10): description, engines, node, main, name, scripts, start, status (+2 more)

## Knowledge Gaps
- **46 isolated node(s):** `name`, `version`, `description`, `main`, `start` (+41 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `toOpenAIPayload()` connect `Community 3` to `Community 0`, `Community 2`?**
  _High betweenness centrality (0.021) - this node is a cross-community bridge._
- **Why does `resolveUpstream()` connect `Community 0` to `Community 2`, `Community 3`?**
  _High betweenness centrality (0.013) - this node is a cross-community bridge._
- **What connects `name`, `version`, `description` to the rest of the system?**
  _46 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Community 1` be split into smaller, more focused modules?**
  _Cohesion score 0.1 - nodes in this community are weakly interconnected._
- **Should `Community 2` be split into smaller, more focused modules?**
  _Cohesion score 0.13450292397660818 - nodes in this community are weakly interconnected._