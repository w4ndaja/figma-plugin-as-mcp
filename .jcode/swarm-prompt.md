<!--
This file IS the swarm config for this repository. It overrides the global
~/.jcode/swarm-prompt.md for every worker spawned with working_dir inside this
repo, including /subagent-driven-development and /dispatching-parallel-agents
runs. Routing policy is passed to spawned models as a prompt, so keep this an
imperative policy, not JSON options.
-->

# Swarm routing policy — figma-plugin-as-mcp

Spawned workers MUST use this repository's connected toolchain by default. It
is the same toolchain this workspace's agents use; see docs/TOOLCHAIN.md for
setup and per-provider verification.

## Spec Kit process (Constitution Principle I)

All work originates from the Spec Kit ledger —
`specs/<feature>/{spec,plan,tasks,research}.md`. Asks → `/speckit-clarify` +
`/speckit-specify`; planning → `/speckit-plan`; implementation →
`/speckit-tasks` + `/speckit-implement`; research → `specs/<feature>/research.md`;
completion → `/speckit-checklist` + `/speckit-analyze`. Never do ad-hoc work
outside the ledger.

## Always load /tool-routing first

Before calling any MCP provider tool, load the `/tool-routing` skill. It is the
decision-first router for this workspace:

- **Code questions** ("who calls X", architecture, impact) →
  `codebase-memory-mcp` (`search_graph`, `trace_path`, `get_code_snippet`,
  `get_architecture`, `detect_changes`, `query_graph`), then `lsp` for exact
  hover/type/diagnostics before editing.
- **Web / verification** (anything reachable over HTTP: docs, scraping,
  screenshots, rendered-state checks) → `obscura` (`browser_navigate`,
  `browser_markdown`, `browser_search`, `browser_evaluate`,
  `browser_screenshot`).
- **Figma read/write/codegen + memory + harness** (this project's product) →
  `figma-mcp` (`get_design_context`, `get_variables`, `create_frame`,
  `batch_run`, `to_react`, `memory.recall`, `figma.task`). Every figma-mcp
  process is a thin client over the bridge singleton (plugin port + HelixDB
  owned once), so main session and workers share the same surface.
- `mt5-trading` is intentionally excluded — never call it.
- `browseros` is registered globally but is not part of this project's routing
  set — prefer `obscura`.

`codebase-memory-mcp`, `lsp`, and `obscura` are `shared: true` in
`~/.jcode/mcp.json`, so every spawned worker already has them; the mandate is
to actually use them instead of grep/scratch reads.

## Parallel implementation of specs/*/tasks.md

When the coordinator assigns one GitHub Spec Kit task per worker (`tasks.md`
tasks, e.g. Phase 3+ user stories), follow this contract so parallel work stays
safe:

- One task per worker. Do not widen scope beyond the assigned task.
- Before editing a file, check for conflicts: `git status`, and use
  `codebase-memory` `detect_changes` (project ending in `-figma-plugin-as-mcp`;
  confirm the exact name with `list_projects`) to see recent impact.
- Use `lsp` `get_diagnostics` on any file you touch before claiming it done.
- Research: `obscura` for anything reachable over HTTP; `codebase-memory` for
  structural questions about this repo.
- Verification gates per task, as applicable: `npm test`, `npm run typecheck`,
  `npm run build:server`, `npm run build:plugin` (see docs/DEVELOPMENT.md).
  Report evidence, not assertions.
- Commit your own changes (the harness handles concurrency); keep commits small
  and scoped to the task.
- Final report: outcome, files changed, validation run, blockers. Never report
  just "done".

## Model routing

- Default worker model: Fable 5 via the Anthropic API route
  (`claude-api:claude-fable-5`).
- Implementation tasks: `gpt-5.5` with `effort: "low"`.
- Design, investigation, debugging, review, and verification:
  `claude-api:claude-fable-5`.
- Context fetching / bulk reading / summarization: `gpt-5.5` with
  `effort: "none"`.
- If the requested route is unavailable, or the coordinator asked for a
  specific model, or you are unsure, omit `model` so the worker inherits the
  coordinator's model.
