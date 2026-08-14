# Data Model: FreeMCP for Figma — Universal MCP Bridge

**Date**: 2026-08-13 | **Spec**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

## Entities

### DesignContext
Normalized, framework-agnostic description of a Figma node subtree — the unit
produced by read tools, consumed by codegen. Mirrors Figma's node graph with
only the properties the feature uses.

| Field | Type | Notes |
|-------|------|-------|
| `id` | string | Figma node id |
| `name` | string | node name |
| `type` | string | e.g. `FRAME`, `RECTANGLE`, `TEXT`, `VECTOR`, `COMPONENT`, `INSTANCE` |
| `bounds` | `{ x, y, width, height }` | absolute bounds (FR-104) |
| `fills` | Paint[] | SOLID / GRADIENT_* / IMAGE (FR-101) |
| `strokes` | Paint[] | with strokeWeight |
| `effects` | Effect[] | shadow, blur, etc. (FR-101) |
| `text` | `{ characters, fontFamily, fontSize, fontWeight, lineHeight, alignHorizontal, alignVertical } \| null` | only for TEXT nodes (FR-101, FR-203) |
| `layout` | `{ mode, itemSpacing, paddingTop/Right/Bottom/Left, primaryAxisAlignItems, counterAxisAlignItems } \| null` | only when Auto Layout set (FR-205) |
| `variableBindings` | `Record<string, string>` | bound Figma variable id → property (FR-305) |
| `children` | DesignContext[] | recursive; empty for leaf nodes (FR-104) |

**Validation**: `id` required; `bounds` numeric; `children` depth-capped to
avoid stack overflow on 10,000+ node files (edge case) — truncation flagged in
response.

### MCPCommand
Incoming AI-agent command (server side).

| Field | Type | Notes |
|-------|------|-------|
| `id` | string | unique request id (FR-403) |
| `tool` | string | one of the MCP tool names (contracts/tools.md) |
| `params` | object | Zod-validated against `tool-schemas.ts` (FR-404) |
| `confirm` | boolean \| undefined | required `true` for destructive ops (FR-504) |

### PluginBridge
Bidirectional transport between server and plugin over HTTP long-poll. One
plugin instance is a "peer" holding a pending `GET /next` request; the server
queues commands and answers the poll with the next frame.

| Field | Type | Notes |
|-------|------|-------|
| `peerId` | string | assigned on registration |
| `waiter` | `ServerResponse \| null` | the pending `/next` long-poll (answered with the next request frame, or 204 after 20s idle) |
| `connectedAt` | timestamp | for latency/health |
| `busy` | boolean | serialize long write ops |

Protocol in [contracts/protocol.md](./contracts/protocol.md).

### CodeGenerator
Pure function family: `DesignContext → string` per target. No state.

| Target | Output | Maps (FR-304, FR-305) |
|--------|--------|------------------------|
| React | JSX + Tailwind classes | auto-layout → flexbox; variables → CSS custom props |
| Vue 3 | `<script setup>` Composition API SFC | same mapping, scoped style block |
| HTML | semantic HTML + CSS | same mapping, stylesheet block |

### VariableMapping
Figma variable → CSS custom property mapping (FR-305).

| Field | Type | Notes |
|-------|------|-------|
| `figmaVariableId` | string | collection.mode.variable id |
| `name` | string | derived token name (kebab-case) |
| `value` | string \| number | resolved mode value |
| `cssVar` | string | `--<name>: <value>` emitted at `:root` |

## State & Transitions

**Command stack** (in-memory, per session): every executed write op pushes an
entry `{ id, tool, params, undo: () => Promise<void> }` onto the stack.
- `undo` pops the top entry and runs its inverse (e.g. `duplicate_node` →
  `remove` the clone; `create_frame` → `remove`; `apply_fill` → restore prior
  fills). Stack capped at N entries (FR-403, "undo last change").
- Cleared on plugin disconnect / session reset.

**Write consent** (FR-504): server marks tools as `write`. Client must pass
`confirm: true` once per intent; the plugin is never asked twice for the same
batch (`batch_run` carries a single consent).

## Relationships

```text
AI Agent ──MCP/STDIO──▶ MCPCommand ──▶ PluginBridge(HTTP long-poll) ──▶ Figma Plugin
                              │                                  │
                              └── CodeGenerator ◀── DesignContext ─┘
                                                        ▲
                                                  VariableMapping
```
