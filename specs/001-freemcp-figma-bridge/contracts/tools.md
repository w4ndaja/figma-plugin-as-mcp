# Contract: MCP Tool Surface

The MCP server exposes these tools to AI agents. Every tool's input is
validated with the Zod schema in `packages/contracts/src/tool-schemas.ts`
(source of truth) before dispatch (FR-404). All write tools require
`confirm: true` (FR-504); all read tools that return a node tree return a
`DesignContext` as defined in [data-model.md](../data-model.md).

**Read**

| Tool | Purpose | Key params |
|------|---------|-----------|
| `get_selection` | Current selection, or node by id → `DesignContext[]` (FR-101, 104, 105) | `nodeId?`, `maxDepth?` |
| `get_design_context` | Deep hierarchical context for a subtree (FR-104) | `nodeId`, `maxDepth?` |
| `get_metadata` | Lightweight node tree (ids, types, names, bounds) | `nodeId?` |
| `get_screenshot` | Raster/SVG export of a node, base64 (FR-101 asset) | `nodeId`, `format: png\|jpg\|svg`, `scale?` |
| `get_variables` | Local variables + collections + mode values (FR-102) | — |
| `get_styles` | Local text/effect/grid styles (FR-103) | — |
| `get_components` | Local components + component sets with importable keys (FR-106) — the input to `create_component_instance` | — |
| `get_page_children` | Top-level nodes on the current page: id/name/type/bounds (FR-107) | — |

**Write** (require `confirm: true`)

| Tool | Purpose | Key params |
|------|---------|-----------|
| `create_frame` (FR-201) | Frame at position/size, optional Auto Layout | `name?`, `x`, `y`, `width`, `height`, `layout?`, `parent?`, `primaryAxisSizing?`, `counterAxisSizing?`, `stroke?`, `strokeWeight?`, `cornerRadius?` |
| `create_shape` (FR-202) | rectangle/ellipse/polygon | `type`, `x`, `y`, `width`, `height`, `fill?`, `stroke?`, `strokeWeight?`, `cornerRadius?`, `parent?`, `layoutAlign?`, `layoutGrow?` |
| `create_text` (FR-203) | Text node with font props + text polish | `characters`, `x`, `y`, `fontFamily?`, `fontSize?`, `fontWeight?`, `color?`, `alignHorizontal?`, `parent?`, `layoutAlign?`, `layoutGrow?`, `lineHeight?`, `letterSpacing?`, `textCase?`, `textDecoration?`, `textAutoResize?` |
| `apply_fill` (FR-204) | Apply solid/gradient fill to an existing node | `nodeId`, `fill: { type, color?, stops?, imageUrl? }` |
| `set_auto_layout` (FR-205) | Direction, padding, spacing, alignment | `nodeId`, `mode`, `itemSpacing?`, `padding?`, `primaryAxisAlignItems?`, `counterAxisAlignItems?` |
| `duplicate_node` (FR-206) | Clone preserving props + children | `nodeId`, `offset? {x,y}` |
| `delete_node` (FR-207) | Delete by id (not undoable) | `nodeId` |
| `create_component_instance` (FR-209) | Insert an instance of a component/set by key (local or published library) — reuse the design system instead of rebuilding raw frames | `componentKey`, `name?`, `x?`, `y?`, `parent?`, `overrides?` |
| `create_component` (FR-210) | Author a reusable `ComponentNode` (design-system library) | `name?`, `x`, `y`, `width`, `height`, `layout?`, `parent?`, `primaryAxisSizing?`, `counterAxisSizing?`, `stroke?`, `strokeWeight?`, `cornerRadius?` |
| `set_variable` (FR-211) | Bind a variable to a node property; empty string unbinds | `nodeId`, `property: fill\|strokes\|cornerRadius\|opacity`, `variableId` |
| `apply_style` (FR-212) | Apply a text/effect/grid style; empty string clears | `nodeId`, `kind: text\|effect\|grid`, `styleId` |
| `set_constraints` (FR-213) | Layout constraints: children in auto-layout and frame sizing | `nodeId`, `layoutAlign?`, `layoutGrow?`, `primaryAxisSizing?`, `counterAxisSizing?` |
| `set_effect` (FR-214) | Set arbitrary effect array (e.g. DROP_SHADOW); `[]` clears | `nodeId`, `effects: Effect[]` |
| `batch_run` (FR-208) | Run many write ops in one consented batch (target: 100+ ops < 3s) | `ops: { tool, params }[]`, `confirm` |

**Code generation**

| Tool | Purpose | Key params |
|------|---------|-----------|
| `to_react` (FR-301) | JSX + Tailwind | `nodeId`, `includeStyles?` |
| `to_vue` (FR-302) | Vue 3 Composition API SFC | `nodeId` |
| `to_html` (FR-303) | Semantic HTML + CSS | `nodeId` |

**Utility**

| Tool | Purpose | Key params |
|------|---------|-----------|
| `undo` (FR-403) | Revert last executed write op(s) — creates/duplicates/fills/layout | `count?` (1–100) |
| `ping` | Health + bridge latency | — |

**Cross-cutting behavior**

- **Parenting** (FR-215): `create_frame`/`create_shape`/`create_text`/
  `create_component_instance`/`create_component` accept `parent` to nest the
  created node under an existing node; container types are validated,
  otherwise `BAD_PARENT`.
- **Text polish** (FR-215): `create_text` supports `lineHeight`, `letterSpacing`,
  `textCase`, `textDecoration`, `textAutoResize`, and `layoutAlign`/`layoutGrow`
  for auto-layout children. Font is loaded automatically before setting text.
- **IMAGE fills** (FR-204): `apply_fill` accepts the `IMAGE` type but image
  fills are **deferred** — a remote URL cannot produce the Figma `imageHash`
  a fill needs, so write attempts return `UNSUPPORTED_FILL`.
- **Viewport zoom** (FR-216): after a write/batch that creates nodes, the
  plugin zooms the viewport onto the created ids so the agent sees its result.

**Error envelope** (FR-405): every tool result is `{ ok: true, data }` or
`{ ok: false, error: { code, message, suggestion } }`. `suggestion` carries a
fixable hint (e.g. `"Pass confirm: true"`, `"No plugin connected — open the
plugin in Figma"`).
