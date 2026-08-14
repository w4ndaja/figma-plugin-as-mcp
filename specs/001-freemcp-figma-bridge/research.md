# Research: FreeMCP for Figma — Universal MCP Bridge

**Date**: 2026-08-13 | **Spec**: [spec.md](./spec.md)

Research consolidates established platform knowledge. Items marked *verify at
implementation* are version/API specifics that should be confirmed when the
feature is built (2026-era SDK/plugin versions move fast; the architecture
below is stable).

## R1. MCP Server SDK (TypeScript / Node)

- **Decision**: Build the MCP server with `@modelcontextprotocol/sdk` (TypeScript reference SDK), using a `McpServer` instance with Zod-schema-validated tools, served over `StdioServerTransport`.
- **Rationale**: This is the canonical TS MCP SDK. STDIO transport is what Claude Desktop, Cursor, and VS Code launch for local MCP servers (FR-401).
- **Alternative**: Hand-rolling the MCP JSON-RPC framing — rejected; the SDK gives framing, protocol handshake, and tool registration for free, and it is the de-facto standard.
- *Verify at implementation*: current `@modelcontextprotocol/sdk` major version and any tool-registration API drift since 1.x.

## R2. Figma Plugin ↔ Local Server Bridge

- **Decision**: Local MCP process hosts a plain `node:http` server on `127.0.0.1:3700` exposing three long-poll endpoints: `POST /register` (handshake), `GET /next` (holds up to 20s for a queued request), `POST /result` (command result). The Figma plugin makes an **outbound** HTTP connection to it and registers itself. No inbound TCP to the plugin.
- **Rationale**: Figma plugins run in a sandboxed iframe and cannot accept inbound connections. Critically, the plugin sandbox exposes **`fetch` but no `WebSocket` global** — so HTTP long-poll is the only viable bidirectional push transport. CORS is open (`Access-Control-Allow-Origin: *`) and bodies use `text/plain` to keep POSTs preflight-free. Everything stays on the user's machine (FR-502, US3 offline).
- **Alternative**: Figma CDN-level postMessage relay, or polling figma.ui — rejected; the HTTP long-poll bridge is simpler and lower-latency (SC-010 < 100ms) while satisfying the sandbox's API surface.
- *Verify at implementation*: Figma plugin manifest `networkAccess.allowedDomains` must include `*` (loopback is reachable); confirm `fetch` to `http://127.0.0.1:3700` works in current desktop builds.

## R3. Figma Plugin API surface (stable)

- **Decision**: Use these stable public Plugin APIs, no framework:
  - **Read**: `node.fills/strokes/effects`, `node.children`, `node.boundingBox`/`absoluteBoundingBox`, `node.characters/fontName/textAlignHorizontal` for text, `figma`-traversal for hierarchy (FR-101, FR-104, FR-105).
  - **Variables** (FR-102): `figma.variables.getLocalVariables()`, variable collections + modes.
  - **Styles** (FR-103): `figma.getLocalTextStyles() / getLocalEffectStyles() / getLocalGridStyles()`.
  - **Write** (FR-201..FR-215): `figma.createFrame/createRectangle/createEllipse/createPolygon/createText/createComponent`, `figma.loadFontAsync` before text writes, `node.layoutMode/itemSpacing/padding*/.../primaryAxisAlignItems/counterAxisAlignItems`, `node.fills = [...]` (SOLID/GRADIENT_*; **IMAGE deferred** — needs a Figma imageHash, not a URL), `node.duplicate()`, `node.remove()`, `node.strokes/strokeWeight/cornerRadius`, `node.layoutAlign/layoutGrow`, `node.primaryAxisSizing/counterAxisSizing`, `node.lineHeight/letterSpacing/textCase/textDecoration/textAutoResize`, `node.fillVariableId`/`textStyleId`-style binding, `node.effects = [...]`.
  - **Components** (FR-209, FR-210): NO `getLocalComponents()` API — use `figma.root.findAllWithCriteria({ types: ["COMPONENT", "COMPONENT_SET"] })` + `.key` for local inventory; instances via `ComponentNode.createInstance()` / `ComponentSetNode.defaultVariant.createInstance()`; published-library import via `importComponentByKeyAsync`/`importComponentSetByKeyAsync`.
  - **Export** (screenshot tool): `node.exportAsync({ format, constraint })` → base64/bytes.
- **Rationale**: All long-stable public APIs; requires no Figma REST token (FR-501).
- *Verify at implementation*: no deprecation notices on the specific methods above in current Figma docs.

## R4. Official Figma MCP tool coverage (SC-008 target)

- **Decision**: Mirror the official Figma MCP tool categories via the Plugin API, with our own namespaces. Official server tools observed: design-context reads (`get_design_context`, `get_metadata`, `get_screenshot`, `get_variable_defs`), library/design-system search, image download/upload, device/screenshot. Our equivalents:
  - `get_design_context`, `get_metadata`, `get_screenshot`, `get_variables` map 1:1; `get_components` covers local component inventory.
  - Local component inventory (`get_components`) + page listing (`get_page_children`) implemented; **design-system *search*** (across libraries by query) deferred to a later phase.
- **Rationale**: Replicates the commonly used official read tools (unlimited, free) plus the write tools the official server gates behind paid tiers.
- *Verify at implementation*: refresh the official MCP tool list at build time to confirm ≥ 90% signature parity.

## R5. Design-to-Code generation

- **Decision**: Hand-rolled mapping from a normalized `DesignContext` tree to each target, rather than a third-party codegen library.
- **Rationale**: Existing libs (e.g. figma-to-react, studio-style exporters) output fixed formats and don't expose the Tailwind/Vue-variant control the spec demands (FR-301–305). A tree walker emitting per-framework strings is small and fully controllable.
- **Mappings** (FR-304, FR-305):
  - Auto Layout `layoutMode` HORIZONTAL → `flex-row` / `flex-direction: row`; VERTICAL → `flex-col`; `itemSpacing` → `gap`; `paddingL/R/T/B` → `padding`; `primaryAxisAlignItems` (MIN/CENTER/MAX/SPACE_BETWEEN) → `justify-content`; `counterAxisAlignItems` → `align-items`.
  - Figma variable → CSS custom property `<token>: value` at `:root`, referenced as `var(--<token>)`; framework-specific variant when the target uses design tokens (Vue), keep `var()` for HTML/CSS.
- **Alternative**: commercial Figma codegen APIs — rejected (external API calls violate US3 offline + FR-503).

## R7. Production-ready Figma design methodology (T100, 2026-08-14)

Research synthesized from established Figma platform practice (Figma Help
Center guides: Variables, Auto Layout, Components & variants, and best
practices; Figma Design Systems resource library — help.figma.com and
figma.com/resource-library, consulted during T100) **and** from live
observations driving this bridge against a real file (T099, Aion brief).
Output skill: [skills.md](../../skills.md) at repo root.

**Decision (what production-quality means here)**: a design is production-ready
when (1) every value comes from the design-token system (variables), never
ad-hoc hex; (2) layout is driven by Auto Layout on a 4px grid, not absolute
coordinates; (3) reusable surfaces are components in a named library, not
one-off frames; (4) screens are named per convention and sized to target
(desktop-first ≥ 1280px); (5) the agent verifies its work by reading back the
canvas before declaring done.

**External best practices captured**:
- **Variables > styles > hard-coded values.** Figma guidance: use variables
  (colors, spacing, radii) with `primitives → semantic` layering, and modes
  (light/dark) rather than duplicated styles. This repo's bridge binds them
  via `set_variable` and reads via `get_variables`.
- **Component library before screens.** Build and stabilize components
  (Button, Card, …) with Auto Layout + variable bindings first; assemble
  screens from them. Naming convention (matches the Aion brief):
  `Page/PageName`, `Component/ComponentName[/State]`, `Token/Category/Name`.
- **Auto Layout discipline.** One direction per container, spacing from the
  token scale, children stretch to fill, min/max sizing instead of awkward
  absolute positions; a screen is a tree of auto-layout frames.
- **Review workflow.** Inspect fills/layout/names, export/screenshot, iterate;
  keep a changelog (this bridge has a server-local undo stack + event log).

**Bridge-specific constraints (empirical, T099/T098)**:
- No `create_variable` / `create_style` tool: tokens must already exist in the
  file. Agents must audit `get_variables`/`get_styles`/`get_components` first
  and reuse, never invent.
- `set_variable` binds correctly (verified: fill followed the bound variable),
  but `get_design_context` omits `boundVariables` — verify binds by reading
  the fill color, not the metadata.
- `create_frame` children default to a **white fill** — paint containers
  transparent (SOLID opacity 0) or a surface token or the layout shows white
  blocks on dark themes.
- Auto-layout `layoutAlign: STRETCH` is not reliably honored on create —
  pass explicit widths (parent inner width) instead.
- `get_selection(nodeId)` returns empty unless something is selected in the
  file; use `get_design_context`/`get_metadata` for id-based reads.
- Batches > ~15 ops can exceed the 15 000 ms dispatch timeout: ops still
  execute in Figma but the MCP response is lost. Keep batches ≤ 12 ops and
  read back to confirm.

## R6. Schema validation & messaging (FR-404, FR-405)

- **Decision**: Every MCP tool input validated with **Zod** in the server before dispatch; every bridge command carries a typed envelope; errors return `{ code, message, suggestion }`.
- **Rationale**: Single validation chokepoint at the trust boundary (AI agent input), consistent with the official SDK's Zod integration.