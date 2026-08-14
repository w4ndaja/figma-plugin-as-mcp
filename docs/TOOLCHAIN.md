# Developer Toolchain — Code Intel + Browsing for Spec Kit Workflow

This workspace's GitHub Spec Kit workflow
(`.specify/workflows/speckit/workflow.yml` → `/speckit-implement`) runs inside
coding agents that have four **configured MCP providers** plus a routing skill.
This page documents what is wired, where it lives, and how to reproduce it on a
fresh machine. It is the setup counterpart of
[`DEVELOPMENT.md`](./DEVELOPMENT.md) (how to change the code).

## What is connected

| Provider | Domain | Configured via | Flagship tools |
|----------|--------|----------------|----------------|
| `codebase-memory-mcp` | Structural code graph ("who calls X", architecture, impact) | `~/.jcode/mcp.json` (`shared: true`) + `~/.claude.json` top-level `mcpServers` | `search_graph`, `trace_path`, `get_code_snippet`, `get_architecture`, `detect_changes`, `query_graph` |
| `lsp` | Live TypeScript language server (hover, completions, diagnostics, code actions) | `~/.jcode/mcp.json` (`shared: true`) + lsp-mcp bridge + this repo's `typescript-language-server` devDependency | `start_lsp`, `open_document`, `get_info_on_location`, `get_completions`, `get_diagnostics`, `get_code_actions` |
| `obscura` | Headless browser (docs, scraping, screenshots, rendered-state checks) | `~/.jcode/mcp.json` (`shared: true`) | `browser_navigate`, `browser_markdown`, `browser_search`, `browser_evaluate`, `browser_screenshot` |
| `figma-mcp-bridge` | Figma read/write/codegen (the product this repo builds) | Harness-managed (auto-connected) | `get_selection`, `get_design_context`, `get_variables`, `create_frame`, `batch_run`, `to_react` |

`mt5-trading` is intentionally **excluded** from routing (see the
`/tool-routing` skill). `browseros` is also registered globally in the same
file but is not part of this project's routing set.

## Process layer

GitHub Spec Kit (`/speckit-*` commands, `.specify/workflows/speckit/workflow.yml`)
is the process layer: specify → plan → tasks → implement, with review gates.
The providers below execute that workflow's tasks; they never bypass the
ledger (`specs/<feature>/{spec,plan,tasks,research}.md`). Constitution
`.specify/memory/constitution.md` Principle I ratifies this.

## The routing skill

**Always load `/tool-routing` before calling any provider tool.** It is the
decision-first router: code questions → `codebase-memory` then `lsp`; anything
over HTTP → `obscura`; design work → `figma-mcp-bridge`.

- Repo copy: `.claude/skills/tool-routing/SKILL.md`
- User copy (loaded globally by the harness): `~/.jcode/skills/tool-routing/SKILL.md` (identical)
- Companion user skill: `~/.jcode/skills/codebase-memory/SKILL.md` (graph tool quick-reference)

`AGENTS.md` carries a condensed version of this table so every session —
including `/speckit-implement` runs — sees the providers on startup.

## Swarm / sub-agent defaults

Spawned workers (swarm, `/subagent-driven-development`,
`/dispatching-parallel-agents`) get the same toolchain by default. The
per-project swarm prompt `.jcode/swarm-prompt.md` overrides the global
`~/.jcode/swarm-prompt.md` (when present) for workers whose working directory
is this repo. It mandates loading `/tool-routing` first, maps each provider to
its domain, and defines the parallel `tasks.md` contract: one task per worker,
`codebase-memory` `detect_changes` before edits, `lsp` diagnostics before
claiming done, `obscura` for HTTP research, and the npm gates as evidence.

To make it the default for every project on this machine, copy
`.jcode/swarm-prompt.md` to `~/.jcode/swarm-prompt.md`.

## Reproduction on a fresh machine

### 1. Install the binaries

- **codebase-memory-mcp** — install the provider binary (e.g. the official
  `codebase-memory-mcp` distribution) and note its executable path.
- **obscura** — install the `obscura` headless-browser binary.
- **lsp-mcp bridge** — install the LSP MCP bridge (the `lsp` provider), which
  spawns a language server. The bridge is configured to run
  `typescript-language-server` in this repo.

### 2. Register the providers (user-global, `shared: true`)

Add to `~/.jcode/mcp.json` (same shape is accepted under `mcpServers` in
`~/.claude.json`):

```json
{
  "servers": {
    "codebase-memory-mcp": {
      "command": "C:/path/to/codebase-memory-mcp.exe",
      "args": [],
      "env": {},
      "shared": true
    },
    "lsp": {
      "command": "C:/Program Files/nodejs/node.exe",
      "args": [
        "C:/path/to/lsp-mcp/dist/index.js",
        "typescript",
        "C:/Program Files/nodejs/node.exe",
        "C:/path/to/figma-plugin-as-mcp/node_modules/typescript-language-server/lib/cli.mjs",
        "--stdio"
      ],
      "env": {},
      "shared": true
    },
    "obscura": {
      "command": "C:/path/to/obscura.exe",
      "args": ["mcp"],
      "env": {},
      "shared": true
    }
  }
}
```

### 3. Install the project LSP servers (committed)

The TypeScript language server is pinned as a repo devDependency so the
project-scoped `.vscode/settings.json` (`typescript.tsdk`) and the `lsp` MCP
bridge both resolve it from `node_modules`, not from the global npm cache:

```bash
npm install           # installs typescript-language-server (devDependency)
```

### 4. Verify the wiring

```text
mcp list                              # codebase-memory-mcp, lsp, obscura Connected; figma-mcp-bridge ping responds but stays disconnected until the Figma desktop plugin is opened
skill list                            # /tool-routing and /codebase-memory present
skill load tool-routing               # routing skill loads cleanly
```

Per-provider smoke checks (see below for what each should return).

## Provider quick-starts

### codebase-memory (structural graph)

1. `index_status(project="C-Users-User-code-figma-plugin-as-mcp")` — is the
   repo indexed? (The `project` name is the repo path with separators replaced
   by `-`; run `list_projects` on a fresh machine to confirm the exact name.)
2. Not indexed → `index_repository(repo_path="<repo>", mode="fast", intent=...)`.
3. `search_graph(project="C-Users-User-code-figma-plugin-as-mcp", query="bridge host")` — find symbols.
4. `trace_path(function_name="...", project="C-Users-User-code-figma-plugin-as-mcp", direction="both")` — callers/callees.
5. `detect_changes(project="C-Users-User-code-figma-plugin-as-mcp", since="HEAD")` — impact of local work.

Gotchas: `query_graph` caps at 200 rows; `trace_path` needs exact names — run
`search_graph` first; results paginate via `has_more` / `offset`.

### lsp (live TypeScript intellisense)

1. `start_lsp(root_dir="<repo>")` once per session.
2. `open_document(file_path="<repo>/packages/server/src/bridge/host.ts", language_id="typescript")`.
3. `get_info_on_location(...)` at a symbol, or `get_diagnostics(file_path=...)` for the file.
4. `close_document(file_path=...)` when done.

### obscura (headless browser)

1. `browser_navigate(url)` (or `browser status` / `browser setup` first if the bridge is cold).
2. `browser_markdown()` / `browser_search(query)` to read; `browser_screenshot()` for visuals.
3. `browser_evaluate(expression)` for dynamic/rendered-state checks.

Limitation (v0.2.0): no HTTP POST form navigation — use GET flows or
`browser_evaluate`-driven navigation.

### figma-mcp-bridge (this project's product)

1. `ping` — health check; returns bridge connectivity + latency.
2. `get_selection` / `get_design_context(nodeId)` to read a design.
3. Writes require `confirm: true`; use `batch_run` for bulk.

## Where the Spec Kit workflow consumes this

- `AGENTS.md` — provider table + routing instruction on every session start
  (kept outside the agent-context managed `SPECKIT` block so context updates
  never wipe it; the intro deliberately does not spell out the marker
  comments, because the updater matches them by literal string).
- `specs/001-freemcp-figma-bridge/tasks.md` — Phase 10 "Toolchain & Skill
  Integration" tasks record the wiring and the provider smoke tests.
- `.claude/skills/tool-routing/SKILL.md` — canonical routing skill, mirrored to
  `~/.jcode/skills/` for global availability.