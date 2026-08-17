# Quickstart — Figma Harness Manual E2E

> **Status: Task 15 COMPLETE (2026-08-17) — see §0.**

## 0. Validation status (2026-08-17 audit session)

**Live pass done.** With the Figma desktop plugin connected to the
supervisor-owned bridge (port 3700, `~/.figma-bridge-mcp/pid`), the 5
quickstart tasks ran end-to-end through the harness: `figma.task` → jcode
worker → shared bridge → plugin, all `ok:true`, one attempt each
(`packages/harness/e2e-live.mts`, transcript `e2e-live.out.log`; details in
`tasks.md` T015). Created frame `#86:2` "Frame/Title" with title text
`#86:3`, fill bound to token `bg/primary` with read-back verification, React
codegen token-mapped; memory after `{ Task:6, Decision:6, Skill:8 }`;
`figma.recall` returned Decision hits with `taskId` provenance.

Earlier verification against `packages/harness/dist/index.js` over MCP stdio:

- Tool surface = exactly `figma.task`, `figma.recall`, `figma.status` (FR-601).
- `figma.status` → `{ Skill: 8, ... }`, bridge `connected:false` with the
  FR-620 reason — harness-control has no bridge access of its own, by design
  (the real plugin state is on the shared bridge `GET /health`).
- `figma.recall("apply design tokens to a button component", k=3)` → 3 Skill
  hits with provenance and vector scores — FR-613/623 work cross-process
  after `npm run seed:skills` (8 sections).

**Blocker B (worker LLM path) — RESOLVED 2026-08-17**: `figma.task` now spawns
the real worker end-to-end. With the pinned `.harness/llm.json`
(`openai-compatible` / `opencode-free`) a run returned
`{ ok:true, summary:"worker path OK", nodeHandles:[], cost:0.0266,
contextBytes:3146, attempts:1 }` in ~13s; a fresh process afterwards reported
`lastTask {id:2000}`, memory `{ Task:1, Decision:1, Skill:8 }`, and
`figma.recall("worker path verification")` returned the Decision hit with
provenance `taskId:2000` (SC-023/SC-025 cross-process persistence live).
Root cause of the earlier provider-400 (`Invalid 'tools[30].function.name'`):
the dot-named worker-facing MCP tools (`figma.task`, `memory.context/record/
recall`) were in the worker's shared MCP set. `figma-memory` was removed from
`.jcode/mcp.json` in `11ac580`; the working set is inlined into the worker
prompt host-side by `worker/run.ts`, and `run.ts` persists Task/Decision nodes
itself (FR-605 intent intact). `figma-memory` remains built + tested for the
future daemon (impl B).

This quickstart walks a full manual pass: install, seed skills, open the
Figma plugin, run 5 real tasks through the harness, recall a decision from a
fresh session, and spot-check that main-session context stayed flat.

## Prerequisites

- Windows host, Node.js ≥ 20 LTS, no Docker (SC-024).
- Figma desktop app with this repo's plugin installed
  (`packages/plugin`, see `docs/DEVELOPMENT.md`).
- The bridge server (`packages/server`) buildable — the worker connects to it,
  not the main session (FR-620).

## 1. Install

```bash
npm install                 # workspace deps incl. packages/harness
npm run typecheck           # strict tsc green
npm test                    # unit + gates + flatness suites green
```

## 2. Seed skills

```bash
npm run seed:skills         # reads repo skills.md → Skill nodes (idempotent)
npm run seed:skills         # run twice: still one Skill per section (FR-613)
```

## 3. Register harness-control and open Figma

```text
mcp list                    # figma-harness Connected; figma-mcp-bridge NOT in the main session (FR-620)
skill load tool-routing     # design work routes to figma-harness
```

Open the Figma desktop app and start the plugin, then confirm from the main
session:

```text
figma.status                # plugin connected: true, last task: none, memory: seeded Skill nodes
```

## 4. Run 5 real tasks

From the main session, issue 5 `figma.task` calls against a real file, each
returning only `{ ok, summary, nodeHandles, cost, contextBytes }`:

1. Read the current selection and summarize the top-level frame structure.
2. Pull the file's variables and list the color token names.
3. Create one simple frame with a title text node (batch ≤ 12, `confirm: true`).
4. Change the fill of the created frame to a token color (read-back verify).
5. Generate React code for the frame you built.

For each, record: `ok`, `summary` length, `nodeHandles` count, `contextBytes`,
and `cost`. Every response must respect the schema caps (summary ≤ 400 chars,
nodeHandles ≤ 20, non-negative `contextBytes`/`cost`).

## 5. Recall a decision from a fresh session

Start a fresh main session (new context), then ask the harness about what was
done:

```text
figma.recall("what frame structure did we build and why")
```

Expected (FR-623, SC-023): compact hits with provenance — what was built,
which file/node, when, and why — without re-prompting the worker.

## 6. Flatness spot-check (Task 15 gate)

- Per-iteration main-session context = the summary only (SC-020). Verify the
  5 summaries are comparable in size regardless of how much Figma work each
  task did (e.g. task 3's create + task 5's codegen do not produce larger
  main-session context than task 1's read).
- Confirm `contextBytes` (worker side) stays bounded and does not grow across
  the 5 iterations (SC-021/022). A killed worker mid-task should resume from
  HelixDB state on the next `figma.status` (SC-025).

## Troubleshooting

- `figma.status` says plugin disconnected → the worker-spawned bridge needs the
  Figma desktop plugin running; reopen it and retry.
- Recall returns nothing after seeding → re-run `npm run seed:skills` and check
  the data dir `.harness/data` exists.
- Anything ambiguous or broken → record it in `research.md` and fix before
  closing Task 15; this draft is the checklist for that pass.

## See also

- Architecture + run guide: [`docs/HARNESS.md`](../../docs/HARNESS.md)
- Feature spec (FR-6xx / SC-02x): [`spec.md`](./spec.md)
- Tasks and implementation order: [`plan.md`](./plan.md)