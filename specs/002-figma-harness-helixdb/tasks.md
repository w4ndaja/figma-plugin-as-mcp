# Tasks: Figma Harness — Detached Sub-Agent with HelixDB Memory

**Input**: Design documents from `/specs/002-figma-harness-helixdb/`

**Prerequisites**: plan.md (required), spec.md (required for user stories), research.md

**Tests**: Vitest. Pure logic (protocol, gates, memory adapter, embedder, summary
builder) unit-tested; worker orchestration integration-tested with fake `LlmCpu`
+ mock bridge; Task 13 is the automated flatness E2E gate (SC-020/021/022);
Task 15 is the real-Figma manual E2E (SC-023/025).

**Organization**: Tasks follow `plan.md` Task 1–15. Status reflects the actual
implementation history (reconstructed ledger; commits listed as evidence).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US4)
- Include exact file paths in descriptions

## Path Conventions

`packages/harness/src/`, `packages/harness/test/`, `specs/002-figma-harness-helixdb/`

---

## Phase 1: Spikes (Research Gates)

**Purpose**: Verify the two hard external assumptions (embedded HelixDB on
Windows, jcode spawn + local embedder) BEFORE building the package.

- [X] T001 Spike — HelixDB embedded on Windows (no Docker): `@helix-db/helix-db@3.0.4`
  + `@helix-db/helix-db-embedded@0.3.3` install and load; `prebuilds/win32-x64/helixdb_uniffi.dll`
  ships prebuilt; `Client.embedded({ kind: "disk", root, database })` opens;
  write/read via `client.query(batch.toQueryRequest()).send()`; reopen retains
  data. **Evidence**: `5bfe3c8`; `research.md` R2 VERIFIED. Gotchas recorded:
  disk `root` must `mkdirSync` + canonicalize; batches wrapped in
  `toQueryRequest()`.
- [X] T002 Spike — jcode headless spawn + local embedder: `jcode run --json
  <message>` runs one headless session and exits with machine-readable JSON
  (research.md R4); `@huggingface/transformers` + `Xenova/all-MiniLM-L6-v2`
  pipeline `feature-extraction` { mean, normalize } → 384-dim, offline after
  first download (research.md R3). **Evidence**: `c63c3b0`, `b19a5db`.

---

## Phase 2: Package, Protocol, Memory Core

- [X] T003 Scaffold `packages/harness` workspace (package.json, tsconfig,
  root workspaces, vitest include, esbuild with external HelixDB/transformers).
  **Evidence**: `ce099c6`, `3edd480` (per-package tsconfig).
- [X] T004 Protocol: `src/protocol/brief.ts` (TaskBrief) + `src/protocol/summary.ts`
  (TaskSummary: summary ≤ 400 chars, nodeHandles ≤ 20, non-negative
  contextBytes/cost, reason required when ok:false). **Evidence**: `00b730b`;
  `test/protocol.test.ts` (23 tests).
- [X] T005 Memory: `MemoryStore` interface, R5 schema (labels File/Node/
  Component/Variable/Style/Skill/Task/Decision; edges PARENT_OF/INSTANCE_OF/
  BINDS/TOUCHED_BY/DECIDED_IN/IN_FILE; FTS + vector indexes), HelixDB embedded
  disk adapter (`defaultDataDir()` = `HARNESS_DATA_DIR` else `<repo>/.harness/data`).
  **Evidence**: `33703c4`; `test/memory.test.ts` (in-memory + disk reopen,
  FTS, vector, link round-trip).
- [X] T006 Embedder: `Embedder` interface, deterministic `TestEmbedder`,
  offline `LocalEmbedder` (384-dim, L2-normalized). **Evidence**: `b19a5db`;
  `test/embed.test.ts` (6 tests, model from HF cache).
- [X] T007 Seed skills: `src/memory/seed.ts` splits `skills.md` → `Skill`
  nodes, idempotent (one per section). **Evidence**: `73eedf9`,
  `46af32b` (seed:skills script); `test/seed.test.ts`. **Live verification
  (Task 15 session)**: seeded 8 Skill sections into `<repo>/.harness/data`;
  recall returns them with provenance.

---

## Phase 3: Gates, LLM Seam, Worker

- [X] T008 Gates library: rule cards + enforcement (`batchSizeOk` ≤ 12,
  `hasConsent` confirm:true, `retryAllowed` ≤ 2, `undoOnFailure`; audit-first/
  read-back cards). **Evidence**: `e8e8943`; `test/gates.test.ts` (22 tests).
- [X] T009 LlmCpu seam: `types.ts` interface, `jcode.ts` impl A (headless
  spawn, `parseJcodeRunJson` handles compact + pretty-printed stdout),
  `direct.ts` impl B stub (NOT_IMPLEMENTED). **Evidence**: `9fce52f`,
  `11ac580` (config-override fusion via `.harness/llm.json`);
  `test/worker.test.ts` scripted-child coverage.
- [X] T010 Worker orchestration: `src/worker/context.ts` (compact working set,
  hard 8k cap, section drop order), `src/worker/summarize.ts` (nodeHandles
  extraction, contextBytes, cost), `src/worker/run.ts` (recall → prompt →
  LlmCpu → validate → retry ≤ 2 → persist Task/Decision). **Evidence**:
  `4c1df7c`; `test/worker.test.ts` (happy path, retry, cap enforcement,
  max-retries reason).

---

## Phase 4: MCP Surfaces + Flatness Gate

- [X] T011 harness-control MCP: `src/index.ts` + `src/tools/{helpers,task,
  recall,status}.ts` — exactly `figma.task`, `figma.recall`, `figma.status`
  (FR-601), no bridge access of its own (FR-620, `UnreachableBridge`).
  **Evidence**: `714dfd9`, `11ac580`; `test/tools.test.ts`. **Live
  verification (Task 15 session)**: tool list over stdio = exactly the three
  tools; `figma.status` → memory counts per label, bridge disconnected-by-design.
- [X] T012 Worker-side figma-memory MCP: `src/memory-entry.ts` +
  `src/memory-mcp.ts` — `memory.context` (bounded), `memory.record` (rejects
  > 4k chars TOO_LARGE), `memory.recall`; one-line handles only (FR-605).
  **Evidence**: `481aa6e`, `6f0c03e` (build + stdio entry + worker MCP wiring);
  `test/memory-mcp.test.ts` (8 tests).
- [X] T013 Flatness E2E gate: `test/flatness.test.ts` — 20 sequential
  `figma.task` runs; capped summaries, non-growing `contextBytes`, constant
  main-session tokens regardless of op count (SC-020/021/022). **Evidence**:
  `fd0fb6c`, `916b632` (raised timeout for real-HelixDB tests on Windows);
  gate passes in `npm test` (was flaky at 5s, stable at 20s after `755674e`).

---

## Phase 5: Toolchain Detach + Real-Figma E2E

- [X] T014 Toolchain & routing detach (FR-620): `figma-mcp-bridge` removed
  from main-session routing, `figma-harness` added; AGENTS.md + `docs/TOOLCHAIN.md`
  + tool-routing skill updated; `docs/HARNESS.md` + `quickstart.md` created;
  `figma-memory` built as a worker-side server only (never the main session;
  removed from the shared worker MCP set in `11ac580` — see T015 Blocker B).
  **Evidence**: `4f757e8`, `ee47d0e`, `6f0c03e`, `11ac580`; `.jcode/mcp.json`
  final state.
- [X] T015 Real-Figma manual E2E (SC-023/025): run the 5 quickstart tasks
  against a live file, recall a decision from a fresh session, flatness
  spot-check. **COMPLETE 2026-08-17**. Evidence so far:
  - Earlier live runs (`e2e-live.out.log`): `create_frame` → `59:290/291`,
    `apply_fill` + read-back (`E2E/TokenFrame`), `to_react` codegen —
    round-tripped against the real plugin; produced `67b2f21` bridge
    hardening (unwrap `{nodes:[...]}`, undefined-tolerant mappers).
  - Fresh harness-control process (this audit session): `figma.status` →
    `{ Skill: 8 }`, bridge `connected:false` by design (FR-620);
    `figma.recall("apply design tokens to a button component")` → 3 Skill
    hits with provenance + scores (FR-613/623 cross-process).
  - **Blocker A (live canvas)**: needs Figma desktop + plugin connected —
    not available in this audit session; NO_PLUGIN path not yet exercised
    end-to-end (SC-025 resume also untested).
  - **Blocker B (worker LLM path) — RESOLVED 2026-08-17**: the provider-400
    (`Invalid 'tools[30].function.name'`) no longer occurs. Root cause was the
    dot-named worker-facing MCP tools (`figma.task`, `memory.context/record/
    recall`) in the worker's shared MCP set; `figma-memory` was removed from
    the worker's `.jcode/mcp.json` in `11ac580` (the working set is assembled
    host-side and inlined into the prompt by `worker/run.ts`, so the worker
    does not need `memory.context`, and `run.ts` persists Task/Decision nodes
    itself — FR-605 intent intact). `figma-memory` remains built and tested
    for the future daemon impl B.
    **Live evidence (this session, real harness-control over MCP stdio)**:
    - `jcode run --json --quiet -p openai-compatible -m opencode-free` from the
      repo root returns a result (no 400) with the bridge in the shared set.
    - `figma.task("Reply with exactly: worker path OK")` → `{ ok:true,
      summary:"worker path OK", nodeHandles:[], cost:0.026624,
      contextBytes:3146, attempts:1 }` in ~13s — real worker spawn through the
      pinned `.harness/llm.json` (openai-compatible/opencode-free) end-to-end.
    - Fresh process afterwards: `figma.status` → `lastTask {id:2000}`, memory
      `{ Task:1, Decision:1, Skill:8 }`; `figma.recall("worker path
      verification")` → the Decision hit with provenance `taskId:2000`
      (SC-023/SC-025 cross-process persistence verified live).
    Only Blocker A remains; the quickstart §4/§5 real-Figma pass is the
    remaining gate.
  - **Blocker A (bridge contention) — bridge split RESOLVED 2026-08-17**:
    every worker spawn grabbed its own bridge on port 3700, colliding during
    the 5-task E2E. Implemented the ownership split (FR-620):
    - `packages/server/src/bridge/supervisor.ts`: exactly-one main bridge per
      user, tracked by `~/.figma-bridge-mcp/pid` (`{ pid, port, startedAt }`).
      `ensureBridge()` reuses an alive+healthy bridge, kills stale holders,
      and spawns the detached main bridge otherwise; the bridge publishes its
      own pid on listen (`src/index.ts`) and unpublishes on SIGTERM.
    - `packages/server/src/worker.ts` (new): the worker-facing MCP entry
      (`dist/worker.js`, `.jcode/mcp.json` now points at it) is a thin
      client — no listener. It calls `ensureBridge()` then forwards every
      tool call over the new `POST /dispatch` (uniform `{ok,data}|{ok,error}`
      envelope) on the bridge (`src/bridge/host.ts`).
    - **Evidence**: 10 new tests (7 `/dispatch`+`/health` in `bridge.test.ts`,
      3 lifecycle in `supervisor.test.ts`); full suite 145 passed / 1 skipped;
      typecheck + `build:server` green. Live stdio MCP smoke of `dist/worker.js`:
      `initialize` → `figma-bridge-client`, `tools/list` → 27 tools; first
      spawn `(spawned)` wrote pid 16052@3700, second spawn `(reused)` kept
      the same pid. Orphaned pre-split bridge (no pid file) was killed to
      migrate ownership.
  - **Live E2E COMPLETE 2026-08-17** (driver `packages/harness/e2e-live.mts`
    v3; transcript `e2e-live.out.log`). Against a real Figma file with the
    plugin connected to the supervisor-owned bridge (port 3700), the 5
    quickstart tasks ran through the full path harness `figma.task`
    (`wait:false` + `figma.status` polling) → jcode worker → shared bridge
    → plugin. All 5 `ok:true`, `attempts:1`, single task ids
    3000/3002/3004/3006/3008:
    1. Selection audit — read-only, no writes; bridge connected (latency
       136ms); page empty at start.
    2. Variables — 3 collections, 22 variables; color token names listed
       (`bg/primary` #0d1117, etc.).
    3. Created frame `#86:2` "Frame/Title" (480×87, vertical auto layout,
       padding 24/8) + title text `#86:3` "Hello, Aion" (Inter 32/600).
    4. Fill → `bg/primary` #0d1117 (was #161b22/bg/surface); read-back
       verified the bind (SC-023 verify gate).
    5. React/Tailwind codegen for `#86:2`, token-mapped (worker corrected the
       raw codegen text fill to `text-[#e6edf3]` = `--text-primary`).
    Memory after: `{ Task:6, Decision:6, Skill:8 }` (was 1/1/8).
    `figma.recall("what frame structure did we build and why")` → Decision
    hits `id:3005` (provenance `taskId:3004`) and `id:3007`
    (`taskId:3006`) with scores — cross-process persistence against the
    embedded HelixDB (SC-023/025). Summaries are compact and comparable
    across read vs write vs codegen tasks (SC-020 flatness spot-check OK).
    **T015 DONE.**

---

## Self-Review (spec coverage)

- FR-601/620/622/623 → T011/T014 (detach). FR-602/603 → T002/T009/T010.
  FR-604/605 → T008 (gates), T012 (capped record), T013 (invariant).
  FR-610–614 → T001/T005/T006/T007. SC-020/021/022 → T013.
  SC-023 → T007 + T011 recall + T015. SC-024 → T001/T006 + existing guard.
  SC-025 → T010 retry/persist + T015.

## Notes

- Suite status (after `755674e`): `npm test` 18 files — 137 passed, 1 skipped;
  `npm run typecheck` green; `npm run build:{server,plugin,harness}` green.
- Known follow-ups:
  1. ~~`src/tools/active.ts` NOT wired~~ RESOLVED in `9bb954a`: `task.ts`
     `wait:false` runs the worker detached and records start/finish/fail via
     `active.ts`; the main session polls `figma.status` for the `active` run.
  2. Embedder pin: `<repo>/.harness/llm.json` still says `"embedder": "test"`
     (file is gitignored — local config only). `packages/harness/
     verify-embedder.mts` comparison (2026-08-17) showed LocalEmbedder ranking
     is not clearly better than TestEmbedder on 5 seeded-skill queries — see
     research.md R6. Keep the pin until a semantic-quality pass. Note:
     `worker/run.ts` always defaults to `TestEmbedder` for Task/Decision
     persistence while `index.ts`/`memory-entry.ts`/`seed.ts` default to
     `LocalEmbedder`, so removing the pin without aligning that default mixes
     vector spaces.
  3. ~~Task 15 blockers A/B~~ RESOLVED — T015 COMPLETE (see ledger entry).
- Commit after each task or logical group (repo convention).
