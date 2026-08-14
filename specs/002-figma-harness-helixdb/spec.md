# Feature Specification: Figma Harness — Detached Sub-Agent with HelixDB Memory

**Feature Branch**: `002-figma-harness-helixdb`

**Created**: 2026-08-14

**Status**: Draft

**Input**: "The Figma bridge MCP and its skills use too much token because the
whole LLM history keeps growing on each iteration. Detach this MCP to a specific
harness for Figma, using HelixDB as the disk, so the LLM is just the CPU."

## Problem Statement

The main LLM session accumulates Figma tool results (DesignContext trees,
screenshots, variable dumps) and the production skills text into conversation
history on every iteration. Context grows without bound, so token cost scales
with Figma op count and session length. The fix is architectural: detach Figma
work into a per-task sub-agent harness whose context is ephemeral compute, with
HelixDB as the durable memory ("disk") the harness reads and writes around. The
main session only ever exchanges compact summaries.

## User Scenarios & Testing

### User Story 1 - Flat token cost over a long design session (Priority: P1)

**As a developer**, I want to iterate on a Figma design across a long session
(many iterations, many ops per iteration) without the main conversation growing,
so token cost stays flat regardless of how much Figma work happened.

**Independent Test**: Run a 20-iteration E2E design session. Assert the main
session's context per iteration is O(summary) — a 1-op task and a 50-op task
cost the same main-session tokens, and a 2-hour-old session costs the same per
iteration as a fresh one.

**Acceptance Scenarios**:
1. **Given** a design task that runs 50+ Figma ops, **When** the harness
   finishes, **Then** the main session receives only `{ ok, summary,
   nodeHandles, cost, contextBytes }`.
2. **Given** a 20-iteration session, **When** measuring main-session context,
   **Then** per-iteration growth stays flat (numeric threshold, SC-021).
3. **Given** a failing task, **When** the worker retries ≤ 2 times, **Then**
   the summary reports the reason (e.g. `NO_PLUGIN`) instead of a raw stack.

### User Story 2 - Semantic recall from HelixDB (Priority: P1)

**As a developer**, I want to ask "why is this card 24px?" in a later session
and get the original decision, so the harness reconstructs context from memory
instead of re-reading Figma chat history.

**Independent Test**: Complete a design task, end the session, start a new
harness, and `figma.recall` the question. Assert vector+graph retrieval returns
the decision with provenance.

**Acceptance Scenarios**:
1. **Given** a decision recorded in HelixDB (Task + Decision nodes + embedding),
   **When** a fresh session asks a semantically related question, **Then**
   `figma.recall` returns the decision with node handles and timestamp.
2. **Given** the skill library seeded as `Skill` nodes, **When** a task brief
   matches a skill, **Then** the worker loads only the relevant excerpts into
   context, never the whole skills file.

### User Story 3 - Crash-safe resume (Priority: P2)

**As a developer**, I want a worker crash mid-task to not lose work, so the next
task resumes from HelixDB state without re-prompting.

**Independent Test**: Kill a worker mid-batch. Assert partial results are in
HelixDB, the failure summary is returned, and the next task starts from the
persisted graph.

### User Story 4 - Offline, Docker-free (Priority: P2)

**As a DevOps engineer**, I want everything local with no Docker and no external
calls, so I can work in air-gapped Windows environments.

**Acceptance Scenarios**:
1. **Given** embedded HelixDB disk storage, **When** the harness runs,
   **Then** no server, no HTTP, no Docker.
2. **Given** the offline guard, **When** any component attempts an outbound
   call, **Then** it is blocked and logged (existing FR-502 stays intact).

## Requirements

### Harness Architecture (FR-6xx)

- **FR-601**: harness-control MUST expose exactly three stateless MCP tools —
  `figma.task`, `figma.recall`, `figma.status` — with no LLM and no Figma
  bridge access of its own.
- **FR-602**: Every `figma.task` MUST run in its own worker process with
  per-task context that is discarded when the process exits.
- **FR-603**: Worker LLM invocation MUST go through an `LlmCpu` interface with
  two implementations: jcode sub-agent (now) and direct provider API (later).
- **FR-604**: Worker MUST apply deterministic verification gates: audit-first
  (read variables/components/styles before writing), batch ≤ 12 ops,
  read-back verification, `confirm: true` consent on every write, auto-undo of
  a failed batch, and max 2 retries.
- **FR-605**: Every Figma tool result MUST be written to HelixDB immediately;
  only one-line handles MAY be echoed into worker LLM context (the
  **compact-context invariant**, CI-asserted).

### HelixDB Memory (FR-61x)

- **FR-610**: Memory MUST be embedded HelixDB on disk (`Client.embedded`,
  `kind: "disk"`), no Docker, no external service.
- **FR-611**: The design graph MUST use labels `File, Node, Component,
  Variable, Style, Skill, Task, Decision` and edges `PARENT_OF, INSTANCE_OF,
  BINDS, TOUCHED_BY, DECIDED_IN, IN_FILE`.
- **FR-612**: Full-text and vector indexes MUST exist over the researched
  properties (R5); embeddings MUST be computed locally (offline).
- **FR-613**: The production skills file MUST be seeded once as `Skill` nodes
  and retrieved via recall, never loaded wholesale into context.
- **FR-614**: Conversation memory MUST be a persisted `Task → Decision` chain
  with embeddings so later sessions can recall provenance.

### Protocol & Integration (FR-62x)

- **FR-620**: The main session's MCP routing MUST remove `figma-mcp-bridge`
  entirely; the bridge server MUST only be reachable by worker processes
  (detach = the main conversation never sees Figma tool results).
- **FR-621**: Worker MUST return the canonical summary contract `{ ok, summary,
  nodeHandles, cost, contextBytes }` (Zod-validated, shared contract).
- **FR-622**: `figma.task` MUST spawn the worker, await the summary, and return
  it to the main session without any Figma verbosity.
- **FR-623**: `figma.recall(question)` MUST return compact hits with provenance
  (what/where/when/why).

## Success Criteria

- **SC-020 (flat by construction)**: Main-session context per iteration is
  O(summary), independent of Figma op count and session length.
- **SC-021 (numeric threshold)**: In the 20-iteration E2E session, per-iteration
  main-session context stays under the threshold and does not grow with Figma
  op count.
- **SC-022**: Worker `contextBytes` is bounded and CI-asserted.
- **SC-023**: `figma.recall` returns the original decision with provenance in a
  fresh session.
- **SC-024**: Zero external calls, no Docker, all components local.
- **SC-025**: A killed worker resumes from HelixDB state without re-prompting.

## Non-Goals (deferred)

- The persistent daemon (approach 2) — enabled later via the `LlmCpu` seam.
- Changes to the Figma plugin or the bridge protocol.
- Hosted embedding APIs.

## Assumptions

- Windows host, Node ≥ 20, no Docker.
- `@helix-db/helix-db-embedded` ships a prebuilt Windows binding (verify at
  build).
- A Windows-capable local embedding library is available (verify at build).
- jcode swarm can spawn a stateless worker whose context is discarded per task
  (verify at build).
- Tasks are single-user and serialized (one HelixDB writer at a time).