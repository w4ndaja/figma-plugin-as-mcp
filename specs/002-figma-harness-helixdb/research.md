# Research: Figma Harness — Detached Sub-Agent with HelixDB Memory

**Date**: 2026-08-14 | **Spec**: [spec.md](./spec.md)

Research consolidates the decisions behind feature 002. Items marked *verify at
build* are version/API specifics to confirm when implementation starts.

## R1. Token-burn problem (the ask)

- **Problem**: each Figma iteration appends large tool results (DesignContext
  trees, base64 screenshots, variable dumps) and the production skills text into
  the main LLM conversation. Context grows without bound per iteration; tokens
  burned per session scale with Figma op count and session length.
- **Decisions (with user, 2026-08-14)**:
  1. **Sub-agent delegation** — the main session never calls Figma tools
     directly. A Figma harness worker owns the bridge + skills and returns only
     compact summaries.
  2. **Hybrid worker** — LLM for interpretation/decisions; deterministic code
     for verification gates (audit-first, batch ≤ 12, read-back, consent, undo).
  3. **Full HelixDB memory** — working set (design graph, design-system
     knowledge, command/undo history) + conversation memory + vector embeddings
     for semantic recall.
  4. **No Docker** — HelixDB in embedded mode on disk.
  5. **Success = flat by construction + numeric threshold** — main-session
     context per iteration is O(summary), and CI asserts per-task context stays
     bounded.
- **Mechanism**: worker context is per-task and discarded with the process;
  durable state lives in HelixDB, so the LLM is stateless CPU over a persistent
  disk.

## R2. HelixDB (database for AI memory)

- HelixDB is an OLTP **graph-vector** database written in Rust, marketed for
  agent memory, knowledge graphs, and RAG. One labeled property graph; vector,
  full-text, equality, and range indexes are access paths over properties on
  nodes and edges. ACID across graph/vector/text in one transaction.
  (docs.helix-db.com, github.com/HelixDB/helix-db)
- **Node access path (decision)**: the TypeScript SDK `@helix-db/helix-db`
  (Node ≥ 20) composes queries with a DSL and sends JSON AST to
  `POST /v2/query` on a running instance (default `http://localhost:6969`).
- **Embedded path (decision, no Docker)**: a companion package
  `@helix-db/helix-db-embedded` opens a writer/read-only handle **in-process**
  against memory, disk, or S3-compatible storage:
  `Client.embedded({ kind: "disk", root, database })`. Same QueryRequest/source
  contract as server mode; server routing options rejected (no gateway).
  Reopening the same disk source retains data across process lifetimes.
- **Persistence**: disk source is a plain filesystem path; embedded caches are
  bounded per profile (in-memory default). This satisfies "HelixDB as the
  disk" with no server, no HTTP, no Docker.
- **VERIFIED (spike, 2026-08-14, Windows x64, Node 24, no Docker)**:
  `@helix-db/helix-db@3.0.4` + `@helix-db/helix-db-embedded@0.3.3` install and
  load; `prebuilds/win32-x64/helixdb_uniffi.dll` ships prebuilt.
  `Client.embedded({ kind: "disk", root, database })` opens; write/read via
  `client.query(batch.toQueryRequest()).send()`; reopening the same disk source
  retains data across process lifetimes. Gotchas:
  1. disk `root` must exist and canonicalize — build with `resolve(join(dir))`
     and `mkdirSync(root, { recursive: true })` before opening;
  2. batches must be wrapped: `client.query(add.toQueryRequest())` — passing
     the bare `WriteBatch`/`ReadBatch` throws `missing field request_type`.
- *Verify at build*: sequential single-writer access across worker processes
  (tasks are serialized single-user, so one writer at a time; reopen-before-
  write pattern to test in Task 5 tests).

## R3. Local embedding (offline constraint, FR-502/503/US3)

- HelixDB stores vectors as properties; embeddings are computed client-side.
  The offline/air-gapped requirement rules out hosted embedding APIs.
- **VERIFIED (spike, 2026-08-14, Windows x64, Node 24)**:
  `@huggingface/transformers` (v3) + `Xenova/all-MiniLM-L6-v2` pipeline
  `feature-extraction` with `{ pooling: "mean", normalize: true }` returns
  384-dim vectors; first run downloads the model (~16s), afterwards it is
  served from the local HF cache — so runtime stays offline after one-time
  setup. Fallback for tests: deterministic `TestEmbedder` (no model).

## R4. Harness hosting approaches (trade-offs)

| Approach | Shape | Pros | Cons |
|----------|-------|------|------|
| 1. Stateless task-process | worker per task, exits after | real token fix now, no new LLM integration, serialized writes | per-task spawn overhead |
| 2. Persistent daemon | long-lived process, direct LLM API per request | lowest per-task overhead, any client | provider API + keys + daemon lifecycle |
| 3. **Hybrid (chosen)** | jcode-native worker now, `MemoryStore` + `LlmCpu` seams | proves memory model now, daemon = config later | seams must stay honest |

- **Decision**: Approach 3. The harness core is built behind two interfaces —
  `LlmCpu` (LLM invocation) and `MemoryStore` (HelixDB access) — so approach 2
  (direct-provider daemon) is a later implementation of the same seams, not a
  rewrite.
- **VERIFIED (2026-08-14)**: `jcode run --json <message>` runs a single headless
  session and exits, returning machine-readable JSON — this is `LlmCpu` impl A
  (worker = `jcode run` process per task, context discarded on exit).

## R5. Design graph schema (memory model)

- Labels: `File`, `Node` (normalized DesignContext), `Component`, `Variable`,
  `Style`, `Skill`, `Task`, `Decision`.
- Edges: `PARENT_OF`, `INSTANCE_OF`, `BINDS`, `TOUCHED_BY`, `DECIDED_IN`,
  `IN_FILE`.
- Indexes: full-text on `Node.name`, `Skill.text`, `Decision.text`;
  vectors on `Decision.text`, `Task.brief`, `Skill.text`, `Node.name`.
- skills.md is seeded once as `Skill` nodes; workers retrieve relevant excerpts
  via recall instead of loading the whole file into context.
## R6. Embedder quality comparison (2026-08-17)

- **Why**: SC-023 recall quality with `LocalEmbedder` was unverified; the
  production pin `.harness/llm.json` still says `"embedder": "test"`.
- **Method** (`packages/harness/verify-embedder.mts`, kept for re-runs): two
  fresh HelixDB stores, same 8 `skills.md` sections seeded, same 5 semantic
  queries, `recall(q, { k: 3 })`. Both embedders are 384-dim.
- **Result**:
  - `TestEmbedder` (hash-derived, no semantics): top hits are noise
    ("apply design tokens to a button component" → `7. Limits` first).
  - `LocalEmbedder` (HF all-MiniLM-L6-v2): scores are flatter (0.6-2.9) and
    ranking is not clearly semantic either - "which colors and radii come
    from the token library" ranked the correct section (`2. Foundations:
    tokens & theming`) only 3rd (0.693) behind `3. Components before
    screens` (2.271) and `6. Verification gates` (2.196).
- **Findings**:
  1. LocalEmbedder does not yet demonstrate clearly-better recall on these
     seeded skills; the sections are short and share vocabulary, so vector
     ranking is noisy. Keep the `"embedder": "test"` pin (hermetic, fast)
     until a deliberate semantic-quality pass (richer seeded text or a
     better retrieval hybrid).
  2. Default inconsistency: `worker/run.ts` always defaults to `TestEmbedder`
     for Task/Decision persistence, while `index.ts`, `memory-entry.ts`, and
     `seed.ts` default to `LocalEmbedder`. With the pin in place everything is
     TestEmbedder space (consistent). Removing the pin without aligning
     `run.ts` would store Task/Decision vectors in a different space than
     recall queries - fix the default or pass the embedder through before
     un-pinning.
- **Action (2026-08-17)**: user chose `LocalEmbedder`. `worker/run.ts` default
  aligned to LocalEmbedder (was TestEmbedder), `.harness/llm.json` pin flipped
  to `"embedder": "local"`, mixed-space E2E memory wiped and skills re-seeded
  (8 Skill sections, LocalEmbedder space). Live `figma.recall` smoke
  (`packages/harness/recall-smoke.mts`) over the re-seeded store: 8 Skills
  visible; merged vector+full-text recall puts the correct section top-1 for
  2 of 3 probes ("apply design tokens to a button component" →
  `2. Foundations: tokens & theming`; "create a top bar with a primary button"
  → `2. Foundations`; "which colors and radii come from the token library" →
  `3. Components` full-text first, correct `2. Foundations` at rank 3, 0.693).
  Worker tests pass TestEmbedder explicitly to stay hermetic (no model load).
