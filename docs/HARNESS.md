# Figma Harness — Detached Sub-Agent with HelixDB Memory

Architecture and run guide for `figma-harness` (`packages/harness`), the
main-session Figma surface for this repo (feature
[`002-figma-harness-helixdb`](../specs/002-figma-harness-helixdb/spec.md)).

## Why it exists

Figma work produces large, verbose tool results (whole node trees, variable
lists, design contexts). Feeding those into the main LLM conversation grows
context per iteration without bound. The harness detaches Figma work behind a
tiny 3-tool MCP surface so the main session's context stays **flat by
construction**: per iteration it sees only a canonical summary
(`spec.md` FR-620/622, SC-020).

## Detach model

```mermaid
flowchart LR
    M[Main LLM session] -->|figma-mcp: figma.* + memory.* + figma.task/recall/status| F[figma-mcp<br/>one MCP entry]
    F -->|HTTP loopback| B[Bridge singleton<br/>owns plugin port 3700 + HelixDB]
    B -->|plugin| P[Figma plugin]
    F -->|spawn, jcode run --json| W[Stateless worker<br/>context bounded + discarded]
    W -->|same figma-mcp entry| F
    B -->|persists Task/Decision + embeddings| D[(HelixDB<br/>.harness/data<br/>embedded disk)]
```

- The **main session** has one consolidated entry, `figma-mcp`, registering the
  figma tools, the memory tools, and the harness tools on a single server. Every
  call forwards over the bridge's loopback HTTP surface, so Figma results do
  enter the main conversation (the consolidation deliberately supersedes
  FR-620's "main session never sees the bridge" split) and are auto-ingested
  into HelixDB by the bridge (GraphRecorder).
- Each `figma.task` spawns a **stateless worker** (`LlmCpu` impl A today, via
  `jcode run --json`). The worker's context is bounded and discarded after the
  task; a direct-provider daemon (impl B) is deferred behind the `LlmCpu` seam.
- The **worker** boots with the repo's `.jcode/mcp.json`, which points back at
  the same `figma-mcp` entry; its figma-mcp instance reuses the running bridge
  singleton, so no process ever binds the plugin port or opens HelixDB except
  the detached bridge (FR-610/620).
- **HelixDB** (`Client.embedded`, `kind: "disk"`, root `.harness/data`) stores
  the design graph, skills, tasks, and decisions. No Docker, no external
  service (FR-610, SC-024).

## The three tools

| Tool | Input | Returns |
|------|-------|---------|
| `figma.task` | `brief`, optional `fileRef` | Canonical summary `{ ok, summary, nodeHandles, cost, contextBytes }` |
| `figma.recall` | `question`, optional `k` | Compact memory hits with provenance (what/where/when/why; FR-623) |
| `figma.status` | — | Plugin connected (worker-side bridge ping), last task, memory node counts |

## Summary contract

`figma.task` returns only (Zod-validated, `src/protocol/summary.ts`):

```ts
{
  ok: boolean;              // false ⇒ reason required
  summary: string;          // ≤ 400 chars
  nodeHandles: string[];    // ≤ 20 ids the worker touched
  cost: number;             // non-negative, from reported usage
  contextBytes: number;     // non-negative, worker prompt size
  reason?: string;          // required when ok: false
}
```

## Compact-context invariant

- The main session's per-iteration context is O(summary), independent of the
  number of Figma operations and session length (SC-020).
- The worker's working set is assembled with hard caps (≤ ~8k chars): file
  snapshot summary, top-3 skill excerpts, top-3 prior decisions, command tail,
  node handles (`src/worker/context.ts`).
- Worker-side memory tools (`figma-memory` MCP) are capped: `memory.record`
  rejects inputs > 4k chars with `TOO_LARGE`.
- CI gate: 20 sequential tasks assert every summary is within schema caps and
  `contextBytes` does not grow (`test/flatness.test.ts`, SC-021/022).

## Running the Figma surface as an MCP server

The consolidated `figma-mcp` entry is a stdio MCP server built from
`packages/server/src/mcp.ts` (all tool groups on one server; the bridge
singleton is spawned/revived automatically via `ensureBridge`):

```bash
npm install                 # workspace deps
npm run build:server        # builds dist/index.js (bridge) + dist/mcp.js (entry)
node packages/server/dist/mcp.js   # stdio MCP server
```

Register it like any other shared provider (e.g. in `~/.jcode/mcp.json` with
`shared: true`), then:

```text
mcp list                    # figma-mcp should appear Connected (33 tools)
skill load tool-routing     # routes design work → figma-mcp
```

## Seed

```bash
npm run seed:skills         # reads repo skills.md → Skill nodes (idempotent)
```

Idempotent per section hash: seeding twice yields one `Skill` node per section
(plan Task 7, FR-613). Skills are retrieved via recall, never loaded wholesale.

## Data dir and environment

- Default data dir: `.harness/data` at the repo root.
- Override: `HARNESS_DATA_DIR=<path>` (used by memory/helix.ts).
- One writer at a time; tasks are single-user and serialized.

## Worker spawn

`figma.task` spawns a stateless worker via `jcode run --json` with a prompt
built from the compact working set, the gates rule card, and the brief. The
worker's final message is captured as the summary text; `usage` maps to `cost`.

## Offline guarantee

Zero outbound calls: embeddings are computed locally, memory lives on disk,
and the bridge is a local plugin server (FR-612, SC-024).

## Verification gates

| Gate | How |
|------|-----|
| Unit (protocol, memory, embed, gates, tools) | `npm test` |
| Worker orchestration (fake `LlmCpu` + mock bridge) | `npm test` `worker`/`tools` suites |
| Flatness E2E (20 tasks, bounded non-growing summaries) | `npm test` `flatness` |
| Type safety | `npm run typecheck` |
| Manual real-Figma E2E | [`quickstart.md`](../specs/002-figma-harness-helixdb/quickstart.md) (Task 15) |

## Deterministic gates (worker rule cards)

Audit-first, batch ≤ 12, `confirm: true` consent, read-back verification,
auto-undo on failed batch, retry ≤ 2 (`src/gates/*`, FR-604/605).

## See also

- Feature spec: [`specs/002-figma-harness-helixdb/spec.md`](../specs/002-figma-harness-helixdb/spec.md)
- Plan (Tasks 1-15): [`specs/002-figma-harness-helixdb/plan.md`](../specs/002-figma-harness-helixdb/plan.md)
- Research (HelixDB + spawn findings): [`specs/002-figma-harness-helixdb/research.md`](../specs/002-figma-harness-helixdb/research.md)
- Toolchain doc: [`docs/TOOLCHAIN.md`](./TOOLCHAIN.md)
