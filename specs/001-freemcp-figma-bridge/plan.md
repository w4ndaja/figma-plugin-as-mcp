# Implementation Plan: FreeMCP for Figma — Universal MCP Bridge

**Branch**: `001-freemcp-figma-bridge` | **Date**: 2026-08-13 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-freemcp-figma-bridge/spec.md`

## Summary

A local MCP bridge that lets AI coding agents read and write a user's Figma
file through the Figma Plugin API instead of the REST API — bypassing the
official MCP's free-tier rate limits. A Node MCP server (STDIO, Zod-validated
tools) hosts a local **HTTP long-poll** bridge; a Figma plugin connects
outbound to it and executes commands natively. Ships read (design context,
variables, styles, components, page children), write (frames, shapes, text,
fills, auto-layout, duplicate/delete, component instances, component authoring,
variable/style/constraint/effect application, batched), design-to-code
(React/Tailwind, Vue 3, HTML/CSS), and a command stack for "undo last change"
— all offline, no tokens, no external calls.

> **Transport decision**: the bridge is HTTP long-poll (`/register`, `/next`,
> `/result`), NOT WebSocket. The Figma plugin sandbox has **no `WebSocket`
> global** — only `fetch`/`XMLHttpRequest` — so a WebSocket transport was
> removed. CORS is open (`*`) and bodies use `text/plain` to keep POSTs
> preflight-free.

## Technical Context

**Language/Version**: TypeScript 5.x; Node.js >= 20 LTS (MCP server runtime).

**Primary Dependencies**: `@modelcontextprotocol/sdk` (MCP server), `zod`
(validation). No WebSocket dep — the bridge is plain `node:http` long-poll,
because the Figma plugin sandbox has no `WebSocket` global. Figma plugin:
Plugin API only, no runtime framework. Codegen: hand-rolled tree walker (no
library).

**Storage**: N/A — stateless server; conversational state (command stack for
"undo") kept in-memory for the session.

**Testing**: Vitest (unit tests for pure logic: Zod tool schemas, DesignContext
normalizer, codegen mappers, message codec). Figma plugin exercised via the
quickstart manual E2E scenarios; no plugin unit framework.

**Target Platform**: Local Node.js server (STDIO MCP) + Figma Desktop
(Mac/Win) plugin via outbound HTTP long-poll to `127.0.0.1:3700`.

**Project Type**: npm workspace monorepo, two runnable packages (`server`,
`plugin`) + one types-only package (`contracts`).

**Performance Goals**: read < 500ms for files < 1000 nodes (SC-003); 100+ write
ops batched < 3s, no UI block (SC-004, FR-208); bridge latency < 100ms
(SC-010).

**Constraints**: offline-capable, zero external API calls (FR-503, US3); no
Figma REST token (FR-501); single-user local tool; typical files < 5000 nodes.

**Scale/Scope**: single-user local tool; target 5,000+ installs (SC-002); core
read/write/codegen toolset for this feature (design-system search, motion
export deferred).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

The constitution file (`.specify/memory/constitution.md`) is still the
unfilled template — no ratified principles exist yet. Default gates applied
for this plan, consistent with the template's implied rigor:

| Gate | Status |
|------|--------|
| Test-first for non-trivial logic (schemas, codegen, codec) | PASS — plan defines Vitest coverage in `contracts`/`codegen` |
| Simplicity / YAGNI — no speculative features | PASS — deferred design-system search & motion export |
| Security / data privacy — no external transmission, consent before writes | PASS — FR-501/503/504 baked into design |
| User-consent flow before write ops | PASS — FR-504 (see contracts, `confirm` on destructive ops) |

**GATE: PASS** (no violations). Complexity Tracking table not needed.

**Note**: Constitution ratification is outstanding; re-run this check once
`.specify/memory/constitution.md` is filled.

## Project Structure

### Documentation (this feature)

```text
specs/001-freemcp-figma-bridge/
├── plan.md              # This file (/speckit-plan command output)
├── research.md          # Phase 0 output — tech decisions
├── data-model.md        # Phase 1 output — entities
├── quickstart.md        # Phase 1 output — runnable validation
├── contracts/           # Phase 1 output — MCP tools + HTTP bridge protocol
└── tasks.md             # Phase 2 output (/speckit-tasks — NOT created by /speckit-plan)
```

### Source Code (repository root)

```text
packages/
├── contracts/                  # types-only, shared by server + plugin
│   └── src/
│       ├── design-context.ts   # DesignContext (normalized node tree)
│       ├── messages.ts         # HTTP bridge envelope types
│       ├── tool-schemas.ts     # Zod schemas for every MCP tool (source of truth)
│       └── index.ts            # package exports
├── server/                     # MCP server (STDIO) + local HTTP long-poll host
│   └── src/
│       ├── index.ts            # stdio entry; starts long-poll host; registers tools
│       ├── tools/
│       │   ├── index.ts        # tool registration entry
│       │   ├── helpers.ts      # register(), ToolResult → JSON text content
│       │   ├── read.ts         # get_selection, get_design_context, get_metadata,
│       │   │                   # get_screenshot, get_variables, get_styles,
│       │   │                   # get_components, get_page_children
│       │   ├── write.ts        # 13 write ops + batch_run + undo (confirm-gated)
│       │   └── codegen.ts      # to_react, to_vue, to_html
│       ├── bridge/
│       │   ├── host.ts         # HTTP long-poll host (/register, /next, /result)
│       │   └── router.ts       # plugin registry, request routing, write queue, undo
│       ├── codegen/            # mappers/react/vue/html — design-context → code
│       └── state/              # stack.ts (command stack), log.ts (change log)
├── plugin/                     # Figma plugin (TypeScript, Plugin API)
│   └── src/
│       ├── main.ts             # plugin entry: connect, dispatch commands, zoom to result
│       ├── bridge/client.ts    # outbound HTTP long-poll loop + codec
│       ├── figma/
│       │   ├── read.ts         # node → DesignContext normalizer
│       │   ├── write.ts        # write op → Figma API calls + undo prior capture
│       │   ├── variables.ts    # get_variables / get_styles / get_components
│       │   └── batch.ts        # batch_run: many write ops in one tick
│       └── manifest.json       # plugin config (networkAccess: ["*"])
└── package.json                # npm workspaces root
```

**Structure Decision**: A workspace monorepo with `server` and `plugin` split
because they have different build targets (Node vs Figma plugin sandbox) and
cannot share runtime code. The third package, `contracts`, is warranted because
both sides must agree on the DesignContext shape and message envelope — sharing
the Zod schemas and TS types from one source prevents drift. No other
abstractions; codegen and bridge logic live directly in their packages.
