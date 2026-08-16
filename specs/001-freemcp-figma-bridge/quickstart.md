# Quickstart: Validate the FreeMCP Figma Bridge

Runnable validation scenarios that prove the feature works end-to-end.
Contracts & shapes: [tools.md](./contracts/tools.md), [protocol.md](./contracts/protocol.md),
[data-model.md](./data-model.md).

## Prerequisites

- Node.js >= 20, npm (workspaces)
- Figma Desktop installed
- A test Figma file with edit access, open with the plugin enabled
- AI client with MCP STDIO support (Claude Desktop / Cursor / VS Code)

## Setup

```bash
npm install                      # install workspaces (contracts, server, plugin)
npm run build:plugin             # bundles Figma plugin → packages/plugin/manifest.json
# In Figma: Dev menu > Plugins > Development > Import plugin from manifest…
#   select packages/plugin/manifest.json — plugin auto-connects to http://127.0.0.1:3700
npm run start:server             # MCP server: STDIO + HTTP long-poll host (127.0.0.1:3700)
```

Add to the AI client's MCP config (STDIO):

```json
{ "command": "node", "args": ["packages/server/dist/index.js"] }
```

## Scenario 0 — Headless pipeline check (no Figma needed)

Runs the whole bridge with a simulated plugin peer, using the Aion interface
brief (`../aion/figma.md`) as the scenario: confirms the MCP stdio → Router →
BridgeHost → HTTP long-poll → peer → result round-trip, consent flags
(FR-504), batch op re-validation (FR-404), design-token dispatch, and
server-local undo (FR-403) without opening Figma. Everything up to the canvas.

```bash
npm run build:server
node scripts/e2e-headless.mjs     # expect "RESULT: ALL E2E CHECKS PASSED"
```

Requires port 3700 free — stop any running `start:server` first. To run
alongside the always-on session server (which holds 3700), give the harness
its own port: `FREEMCP_PORT=3710 node scripts/e2e-headless.mjs`.

## Scenario 1 — Read, no rate limits (US1, SC-001/003)

1. Open test file, select a frame with nested layers.
2. Ask the AI agent: *"describe this design"*.
3. **Expect**: `get_design_context` returns the full `DesignContext` tree
   (bounds, fills, typography, children) in **< 500ms**; repeat 10+ times with
   no 429 / rate-limit error.
4. Check `get_variables` returns local variables + mode values.

## Scenario 2 — Write to canvas (US2, SC-004)

1. *"Create a card component with title, description, and action button"* →
   `create_frame` (Auto Layout VERTICAL) + `create_text` children appear in
   file.
2. *"Duplicate that button and turn it red"* → `duplicate_node` clone + red
   fill applied.
3. `batch_run` a synthetic job of 100+ ops → completes < 3s, UI responsive.

## Scenario 3 — Consent & undo (FR-504, FR-403)

1. First write op prompts for consent (`confirm: true`); no silent writes.
2. *"Undo last change"* → `undo` reverts the top command-stack entry (clone
   removed, fill restored).

## Scenario 4 — Offline (US3, FR-502/503)

1. Disconnect machine from internet; reconnect plugin + server.
2. Re-run Scenarios 1–2. **Expect**: all ops succeed; logs show zero outbound
   HTTP calls; design bytes never leave the machine.
3. Verify the server's offline guard is armed: attempt `fetch("https://example.com")`
   from a scratch tool — the server rejects it with `[offline] outbound HTTP
   blocked (FR-502)`. Every `request`/`result` frame crosses only loopback
   HTTP (`http://127.0.0.1:3700`), so no non-local traffic is possible.

## Scenario 5 — Design-to-code (US4, FR-301..305)

1. Select a component using Auto Layout + variables.
2. *"Generate React"* → `to_react` outputs JSX with Tailwind classes; verify
   `flex` direction/gap/padding result from Auto Layout mapping and
   `var(--token)` from variable bindings. Repeat for `to_vue`, `to_html`.
3. Run the codegen verification harness (T057) and confirm < 5% pixel diff on
   the 3-component fixture set (SC-005).

## Health

`ping` returns bridge latency; confirm < 100ms (SC-010).

## Known limits (out of scope this feature)

- 10,000+ node exports truncated by `maxDepth` (edge case).
- Design-system search, motion/MP4 export deferred to a later phase.