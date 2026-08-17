# Implementation Plan: Figma Harness — Detached Sub-Agent with HelixDB Memory

**Branch**: `002-figma-harness-helixdb` | **Date**: 2026-08-14 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002-figma-harness-helixdb/spec.md`

## Summary

A new `packages/harness` that detaches Figma work from the main LLM session.
The main session keeps a tiny 3-tool MCP surface (`figma.task`, `figma.recall`,
`figma.status`). Each `figma.task` spawns a **stateless worker** (jcode sub-agent
today via `LlmCpu` impl A; direct-provider daemon later via impl B) whose
context is bounded and discarded. The worker reads a compact working set from
**embedded HelixDB on disk** (`Client.embedded`, no Docker), drives the existing
Figma bridge MCP, persists every result + decision + embedding to HelixDB, and
returns only `{ ok, summary, nodeHandles, cost, contextBytes }`. Deterministic
gates (audit-first, batch ≤ 12, consent, undo, retry ≤ 2, read-back) keep the
worker honest; the compact-context invariant is enforced by capped memory tools
and the summary schema, and asserted in CI. Success = main-session context per
iteration is flat by construction (SC-020) plus a numeric threshold (SC-021).

## Technical Context

**Language/Version**: TypeScript 5.x; Node.js >= 20 LTS.

**Primary Dependencies**: `@helix-db/helix-db` + `@helix-db/helix-db-embedded`
(embedded disk store, no Docker), `zod` (protocol), `@modelcontextprotocol/sdk`
(harness-control + figma-memory MCP servers), local embedding library
(verify at build, offline; `@huggingface/transformers` or `@xenova/transformers`).
Existing `packages/server` bridge and `packages/plugin` are **untouched**; the
harness reuses them as the worker's tool access.

**Storage**: embedded HelixDB disk source (`root: <dataDir>`, `database:
figma-harness`). One writer at a time; tasks are single-user and serialized.

**Testing**: Vitest. Pure logic (protocol schemas, gates, memory adapter with
in-memory HelixDB source, embedder with deterministic test embedder, summary
builder) is unit-tested. Worker orchestration is integration-tested with a fake
`LlmCpu` + mock bridge. Flatness is an E2E gate: 20 tasks, assert per-task
`contextBytes` and summary size bounded and non-growing.

**Constitution Check**: test-first for non-trivial logic (pass), YAGNI
(daemon deferred behind `LlmCpu` seam), privacy/offline (no outbound calls;
local embeddings; existing FR-502 guard intact), consent (write ops keep
`confirm: true`).

## Project Structure

### Documentation (this feature)

```text
specs/002-figma-harness-helixdb/
├── spec.md               # Approved feature spec (FR-6xx, SC-02x)
├── research.md           # HelixDB findings + decisions (R1-R5)
├── plan.md               # This file
├── quickstart.md         # Phase 10 output — manual E2E validation
└── tasks.md              # Phase 2 output (/speckit-tasks)
```

### Source Code (repository root)

```text
packages/
├── harness/                      # NEW — detached Figma harness
│   ├── package.json              # workspace pkg; deps: helix-db embedded, zod, MCP SDK
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts              # harness-control MCP server entry (stdio) — figma.task/recall/status
│       ├── protocol/
│       │   ├── brief.ts          # Zod: TaskBrief { brief, fileRef?, retries? }
│       │   └── summary.ts        # Zod: TaskSummary { ok, summary, nodeHandles, cost, contextBytes, reason? }
│       ├── tools/
│       │   ├── helpers.ts        # register() + ToolResult → JSON text content
│       │   ├── task.ts           # figma.task: build prompt → LlmCpu.run → validate → retry → return
│       │   ├── recall.ts         # figma.recall(question): MemoryStore.recall
│       │   └── status.ts         # figma.status: plugin/memory/summary stats
│       ├── worker/
│       │   ├── run.ts            # orchestration: recall working set → prompt → LlmCpu → validate → persist
│       │   ├── context.ts        # compact working set assembly (bounded, caps enforced)
│       │   └── summarize.ts      # TaskSummary builder + nodeHandles extraction
│       ├── llm/
│       │   ├── types.ts          # LlmCpu { run(prompt): Promise<{ text, usage? }> }
│       │   ├── jcode.ts          # impl A: spawn jcode sub-agent (CLI), capture final summary
│       │   └── direct.ts         # impl B: direct provider API (stub — deferred)
│       ├── memory/
│       │   ├── store.ts          # MemoryStore interface: recall/record/context/seed
│       │   ├── helix.ts          # impl: HelixDB embedded disk client + query adapter
│       │   ├── schema.ts         # labels/edges/index definitions
│       │   ├── seed.ts           # seed skills.md → Skill nodes (idempotent)
│       │   └── embed.ts          # Embedder interface; TestEmbedder; LocalEmbedder (verify)
│       └── gates/
│           ├── audit.ts          # audit-first rule card
│           ├── batch.ts          # batch ≤ 12 rule card
│           ├── consent.ts        # confirm: true rule card
│           ├── verify.ts         # read-back rule card
│           ├── undo.ts           # auto-undo failed batch rule card
│           └── retry.ts          # retry ≤ 2 policy (used by tools/task.ts)
│   └── test/
│       ├── protocol.test.ts
│       ├── memory.test.ts        # in-memory HelixDB source
│       ├── embed.test.ts
│       ├── gates.test.ts
│       ├── worker.test.ts        # fake LlmCpu + mock bridge
│       └── flatness.test.ts      # 20-task E2E gate (SC-020/021/022)
└── package.json                  # add "harness" to workspaces
```

**Structure Decision**: one new package `harness` (like `server`/`plugin` are
separate packages). Memory, gates, and LLM seams are modules inside it; no new
cross-package runtime sharing beyond `contracts` types where already available.
`figma-memory` worker-side MCP (memory.context/recall/record) is a second entry
point in the same package (`src/memory-mcp.ts`) so the worker sub-agent gets a
capped memory toolset without touching the bridge.

## Tasks

### Task 1: Spike — HelixDB embedded on Windows (no Docker)

**Files**: none (research only) → records into `research.md` R2.

- [ ] `npm i @helix-db/helix-db @helix-db/helix-db-embedded` in a scratch dir.
- [ ] Open a disk handle per docs:
  `const client = await Client.embedded({ kind: "disk", root, database })`.
- [ ] Run a smoke write/read query (write a `File` node, read it back).
- [ ] Confirm: (a) Windows napi prebuilt loads, (b) the embedded client's query
  method name/return shape (docs show `Client.embedded(...)`; the query-call API
  is the same QueryRequest contract — pin the exact method here and fix
  `memory/helix.ts` accordingly), (c) sequential reopen of same disk source
  preserves data.
- [ ] Decision gate: if the embedded binding does not load on Windows, STOP and
  re-open the storage decision (portability seam is already `MemoryStore`).

### Task 2: Spike — jcode headless spawn + local embedder

- [ ] Confirm the headless spawn mechanism for `LlmCpu` impl A (jcode CLI /
  swarm spawn) that runs one session with a given prompt and returns the final
  message as stdout. Record the exact invocation in `llm/jcode.ts` and
  `research.md`.
- [ ] Confirm a Windows-capable local embedding package imports and runs a
  tiny model offline; record the import + model in `memory/embed.ts`
  (`LocalEmbedder`) and `research.md` R3. If none available, `TestEmbedder`
  (deterministic) remains the fallback for production recall until one lands.

### Task 3: Scaffold `packages/harness`

**Files**: Create `packages/harness/package.json`, `packages/harness/tsconfig.json`,
modify root `package.json` workspaces, root `vitest.config.ts` include.

- [ ] Add workspace + deps; `npm install`; `npm run typecheck` green.
- [ ] `npm test` green (empty suite).

### Task 4: Protocol (brief + summary)

**Files**: Create `src/protocol/brief.ts`, `src/protocol/summary.ts`,
`test/protocol.test.ts`.

- [ ] Failing tests: TaskBrief parses; TaskSummary caps `summary` ≤ 400 chars,
  `nodeHandles` ≤ 20, `contextBytes`/`cost` non-negative, `reason` required when
  `ok:false`.
- [ ] Implement with Zod; tests pass.

### Task 5: Memory — store interface + HelixDB adapter + schema

**Files**: Create `src/memory/store.ts`, `src/memory/schema.ts`,
`src/memory/helix.ts`, `test/memory.test.ts`.

- [ ] `MemoryStore` interface: `recall(query, {k})`, `record(kind, props,
  embeddings?)`, `context(fileRef?)`, `seedSkills(markdown)`, `close()`.
- [ ] `schema.ts`: labels `File, Node, Component, Variable, Style, Skill,
  Task, Decision`; edges `PARENT_OF, INSTANCE_OF, BINDS, TOUCHED_BY,
  DECIDED_IN, IN_FILE`; full-text on `Node.name/Skill.text/Decision.text`;
  vector properties on `Decision.text/Task.brief/Skill.text/Node.name`.
- [ ] `helix.ts`: `Client.embedded({ kind:"disk", root, database })` (root from
  `HARNESS_DATA_DIR` env, default `<repo>/.harness/data`); queries via the API
  pinned in Task 1; all index/label definitions applied at open; `close()`.
- [ ] Tests (in-memory HelixDB source): node+edge round-trip, full-text recall,
  vector recall with `TestEmbedder`, reopen persistence (temp dir).

### Task 6: Memory — embedder

**Files**: Create `src/memory/embed.ts`, `test/embed.test.ts`.

- [ ] `Embedder` interface `embed(text): Promise<number[]>`; `TestEmbedder`
  deterministic (hash buckets — tests only); `LocalEmbedder` wraps the library
  confirmed in Task 2 (offline tiny model); dims constant.
- [ ] Tests: deterministic behavior of `TestEmbedder`; `LocalEmbedder` returns
  fixed-dim vector (skip-guard when model unavailable in CI).

### Task 7: Memory — seed skills

**Files**: Create `src/memory/seed.ts` (script) + test.

- [ ] Reads `skills.md` at repo root, splits into section chunks, embeds,
  writes `Skill` nodes (label, text, section) — idempotent (delete + rewrite
  per section hash).
- [ ] Test: seeding twice yields one `Skill` per section; recall matches.

### Task 8: Gates library

**Files**: Create `src/gates/{audit,batch,consent,verify,undo,retry}.ts`,
`test/gates.test.ts`.

- [ ] Pure rule cards returning compact instruction text (used to build worker
  prompt) + enforcement helpers: `batchSizeOk(ops)`, `hasConsent(params)`,
  `retryAllowed(attempts)` (≤ 2), `undoOnFailure(entry)`.
- [ ] Tests for each rule and helper.

### Task 9: LlmCpu seam

**Files**: Create `src/llm/types.ts`, `src/llm/jcode.ts`, `src/llm/direct.ts`,
`test/worker.test.ts` (fake impl lives here).

- [ ] `types.ts`: `LlmCpu { run(prompt: string): Promise<{ text, usage?:
  { promptTokens?, completionTokens? } }> }`.
- [ ] `jcode.ts`: spawn via Task 2's confirmed mechanism, capture final
  summary text, map `usage` if reported.
- [ ] `direct.ts`: interface-complete stub that throws `NOT_IMPLEMENTED`
  (deferred daemon).
- [ ] Tests: fake `LlmCpu` records prompt; `jcode` spawn path tested with a
  scripted child in CI (or skipped when jcode CLI absent).

### Task 10: Worker orchestration

**Files**: Create `src/worker/context.ts`, `src/worker/summarize.ts`,
`src/worker/run.ts`, tests in `test/worker.test.ts`.

- [ ] `context.ts`: assemble compact working set — file snapshot summary,
  top-3 skill excerpts (vector recall on brief), top-3 prior decisions, command
  tail, node handles; hard caps (≤ ~8k chars total) enforced.
- [ ] `run.ts`: recall → build prompt (working set + gates card + brief) →
  `LlmCpu.run` → validate TaskSummary → retry ≤ 2 on retryable failures →
  persist Task/Decision nodes + embeddings → return summary.
- [ ] `summarize.ts`: extract `nodeHandles` (ids the agent names in final
  message), compute `contextBytes` (prompt length) + `cost` (usage mapping).
- [ ] Tests with fake LlmCpu + mock bridge: happy path, retry, summary
  validation failure, context cap enforcement.

### Task 11: harness-control MCP (3 tools)

**Files**: Create `src/index.ts`, `src/tools/{helpers,task,recall,status}.ts`,
`test/tools.test.ts`.

- [ ] `figma.task(brief, fileRef?)`: build prompt, run Task 10, return summary.
- [ ] `figma.recall(question, k?)`: MemoryStore.recall → compact hits with
  provenance.
- [ ] `figma.status()`: plugin connected (via bridge ping), last task,
  memory node counts.
- [ ] Tests: tool registration, schema validation, recall path with seeded
  memory.

### Task 12: Worker-side `figma-memory` MCP (capped tools)

**Files**: Create `src/memory-mcp.ts` + tests.

- [ ] Three tools the worker sub-agent gets: `memory.context()` (bounded
  working set), `memory.record(resultJson)` (hard cap: rejects inputs > 4k
  chars with `TOO_LARGE`, writes to HelixDB, returns one-line handle),
  `memory.recall(question)`.
- [ ] Tests: caps enforced, round-trip via MemoryStore.

> **Impl deviation (2026-08-17, T015 Blocker B)**: the pinned jcode worker
> spawn does NOT load `figma-memory` into its shared MCP set — the dot-named
> tools (`memory.context/record/recall`, `figma.task/recall/status`) are
> rejected by strict OpenAI-compatible providers (`^[a-zA-Z0-9_-]+$`). The
> working set is assembled host-side and inlined into the worker prompt by
> `worker/run.ts`, and Task/Decision persistence is done by `run.ts` too, so
> the current impl A worker never needs the memory MCP. The server remains
> built + unit-tested (T012) and is available to the future daemon (impl B),
> where provider tool-name policy is under our control.
>
> **Impl deviation (2026-08-17, T015 Blocker A — bridge split, FR-620)**: the
> main bridge is no longer per-worker. `src/bridge/supervisor.ts` enforces
> exactly one main bridge per user (`~/.figma-bridge-mcp/pid`); the
> worker-facing MCP entry (`dist/worker.js`) is a thin client that reuses or
> spawns that one bridge and forwards tools over `POST /dispatch`. This
> removes the port-3700 contention that blocked the parallel 5-task E2E.
> Task 9's single bridge instance is shared across workers by design.

### Task 13: Flatness E2E gate

**Files**: Create `test/flatness.test.ts`.

- [ ] 20 sequential `figma.task` runs against a fake LlmCpu + mock bridge;
  assert: every summary ≤ schema caps; `contextBytes` non-growing across
  iterations; per-iteration main-session tokens (summary length) constant
  regardless of simulated op count (SC-020/021/022).

### Task 14: Toolchain & routing detach

**Files**: Modify `AGENTS.md`, `docs/TOOLCHAIN.md`, `.claude/skills/tool-routing/SKILL.md`,
`~/.jcode/mcp.json` guidance; create `docs/HARNESS.md` + `quickstart.md`.

- [ ] Main-session routing: `figma-mcp-bridge` removed from main session MCP
  set; `figma-harness` (harness-control) added. Bridge remains configured for
  worker processes only (FR-620).
- [ ] Document worker spawn, data dir, seed command, offline guarantee, and the
  manual quickstart (real Figma: 20-iteration session, flatness spot-check).

### Task 15: Real-Figma manual E2E (quickstart)

**Files**: `specs/002-figma-harness-helixdb/quickstart.md`.

- [X] Seed skills; open Figma + plugin; run 5 real tasks; `figma.recall` a
  decision from a fresh session; verify main-session context flat.
  **COMPLETE 2026-08-17** — 5/5 tasks `ok:true` via `figma.task`
  (`wait:false` + `figma.status` polling) against a live file on the
  supervisor-owned bridge; recall returned Decision hits with `taskId`
  provenance; memory `{ Task:6, Decision:6, Skill:8 }`; summaries compact and
  comparable (SC-020). Driver `packages/harness/e2e-live.mts` (v3). Evidence
  in `tasks.md` T015 + `e2e-live.out.log`.

## Self-Review (spec coverage)

- FR-601/620/622/623 → Task 11, Task 14 (detach routing).
- FR-602/603 → Task 2, Task 9, Task 10.
- FR-604/605 → Task 8 (gates), Task 12 (capped record), Task 13 (invariant).
- FR-610-614 → Tasks 1, 5, 6, 7.
- SC-020/021/022 → Task 13. SC-023 → Task 7 + Task 11 recall + Task 15.
  SC-024 → Tasks 1/6 (no Docker, offline embeddings) + existing guard.
  SC-025 → Task 10 retry/persist + Task 15.

## Execution Handoff

Tasks 1-2 are spikes with decision gates; 3-12 build the package TDD; 13 is the
automated acceptance gate; 14-15 wire and manually validate. Generate `tasks.md`
via `/speckit-tasks` (or inline) before `/speckit-implement`.
