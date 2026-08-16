# Figma Bridge MCP — Production-Ready Design Skills

Skill file for agents driving the **FreeMCP Figma bridge** (`figma-free-mcp`
MCP server, see [README.md](./README.md)). Use this whenever a task involves
creating or editing Figma designs through the bridge: it turns "make a
design" into a repeatable, production-grade process and documents what the
bridge can and cannot do (verified empirically, see
[specs/001-freemcp-figma-bridge/research.md](./specs/001-freemcp-figma-bridge/research.md) R7).

## 0. Working principles

1. **Design-system first.** Tokens → components → screens. Never invent a
   value that exists in the token library; never hand-place what Auto Layout
   can arrange.
2. **Audit before you build.** Always read the file's variables, components,
   styles, and pages before writing anything.
3. **Consent etiquette.** Every write op requires `confirm: true`
   (FR-504). Batch with a single top-level `confirm: true`. The server keeps
   a local undo stack (FR-403) — use `undo` instead of destructive edits.
4. **Verify as you go.** Read back with `get_design_context` / screenshot
   before declaring a step done.
5. **Small batches.** Keep `batch_run` ≤ 12 ops. Larger batches can exceed
   the 15 000 ms dispatch timeout — the ops still execute in Figma, but the
   MCP response is lost, so you lose the created IDs and cannot chain.

## 1. Ground-truth audit (always first)

- `get_page_children` — top-level nodes and the active page id.
- `get_variables` — collections, modes, variable ids, css-var names.
  **This bridge cannot create variables or styles.** If the brief needs
  tokens that don't exist, surface that as a constraint; build with what
  exists and bind it.
- `get_components` — existing component keys for reuse
  (`create_component_instance`).
- `get_styles` — text/effect/grid styles.
- `get_selection` — current selection (empty unless something is selected;
  for id-based reads use `get_design_context` / `get_metadata`).

## 2. Foundations: tokens & theming

- Colors, spacing, and radii live as **variables** (collections with modes).
  Use the semantic names: `bg/primary`, `bg/surface`, `border/default`,
  `text/primary`, `text/secondary`, `color/*`, `spacing/*`, `radius/*`.
- Bind, don't paint: `set_variable` (property `fill`/`strokes`/
  `cornerRadius`/`opacity`, by `figmaVariableId`).
- **Gotcha**: `get_design_context` does not report `boundVariables`.
  Verify a bind by reading the fill color back (it should equal the
  variable's value), not the metadata.
- Spacing scale and radii from tokens; type sizes from the brief's scale
  (12/14/16/20/24/32). Fonts: load Inter for UI, JetBrains Mono for code.

### Design language (Aion — GitHub-dark × Linear)

Every value comes from tokens; never invent colors/radii on the fly.

- **Elevation**: L0 = page `bg/primary`; L1 = surface + 1px
  `border/default` + `radius/large` (cards, panels, sidebar); L2 = overlay
  (dim 0.55) + `DROP_SHADOW 0 8 24 rgba(0,0,0,.5)` (command palette, modals)
  via `set_effect`.
- **Layout**: desktop-first 1280 px; 240 px sidebar column; content column
  ~1040 px with 24 px padding; 4 px grid, section spacing 24.
- **Type**: Inter 12/13/14/16/20/24, weights 400/500/600/700. Page title
  24/700, section 20/600, body 14/400, meta 12. JetBrains Mono 11/12 for
  code, diffs, terminal, tokens.
- **Status semantics**: running = blue, complete = green, review = purple,
  paused = yellow, error = red; 8 px dots.
- **Active nav state**: blue-tint fill (blue 15%) + text/primary (500).
  Hover = surface + border (document in code, not a separate node).
- **Push buttons**: Primary = blue fill + white text; Secondary = surface +
  border; Ghost = borderless secondary text; Danger = red fill + white.
- **Cards are flat** (L1), not raised: border-only elevation in dark mode.
- **Backgrounds must match tokens.** Every FRAME/COMPONENT fill is one of:
  `bg/primary`, `bg/surface`, a `color/*` (solid or tinted via opacity), or
  transparent (SOLID, opacity 0) for layout wrappers. A default white fill
  is a defect — `get_design_context` must never show un-tokenized whites on
  page components.

## 3. Components before screens

- Build the library first with `create_component`: Button, Card, Toast,
  SidebarItem, Tab, StatusDot, StatusPill, MessageBubble, ToolCall,
  TaskCard, TopBar, Sidebar, etc. Components get Auto Layout + token-bound
  fills, children attach via `parent`.
- Name per convention (matches the Aion brief):
  `Component/ComponentName[/State]`, `Page/PageName`, `Token/Category/Name`.
- **Chrome is a component, never inline.** Every page is composed from
  component instances:
  - `Component/Sidebar/<Page>` — one component per active page
    (`Sidebar/Dashboard`, `Sidebar/Tasks`, `Sidebar/DesignLab`,
    `Sidebar/MemoryManager`, `Sidebar/Settings`, `Sidebar/AuditLog`). The
    bridge cannot author variant sets (`COMPONENT_SET`), so "variants" are
    separate components named by state — the standard workaround, and they
    behave like variants for instancing.
  - `Component/TopBar` — title/subtitle block + one primary button; override
    `Title`, `Subtitle`, `Label` per page. **Must be created FIXED
    `992×56`** (`counterAxisSizing`/`primaryAxisSizing: FIXED`); a
    content-sized TopBar pushes the action off the right edge and is a bug,
    not a variant.
  - **Every page needs a header.** Either a `TopBar` instance spanning the
    content column or a named, documented specialized header (e.g.
    `Header` on TaskDetail/SyncLog for multi-action top bars). Never leave a
    page's content starting without a topbar zone — create the header first,
    then add sections below.
  - Pages attach the Sidebar/TopBar instances as canvas overlays
    (`parent` = page id, absolute x/y) and reserve space on the page frame
    via `set_auto_layout` padding (sidebar 240 left; topbar ~96 top). This
    is required because child order in Auto Layout is append-only.
- States/variants: the toolset has no variant builder — represent states
  with duplicates + overrides (`duplicate_node`, `apply_fill`, text
  changes) and note it in the changelog.
- Reuse library components on screens with `create_component_instance`
  (componentKey from `get_components`) instead of rebuilding frames.
- **Text overflow rules** (prevent clipped text):
  - Create body/paragraph text with `textAutoResize: "HEIGHT"` so overlay
    overrides wrap instead of spilling out of the frame.
  - Prune copy to one line for fixed-width capsules: button labels
    (≤ 18 chars), tokens, status pills, file rows.
  - `create_text` has no post-hoc size editor — recreate the node if a
    string changes length materially.

## 4. Auto Layout discipline

- One direction per container (`HORIZONTAL`/`VERTICAL`), spacing from the
  token scale, explicit `padding` (4px grid), `primaryAxisAlignItems` /
  `counterAxisAlignItems` for alignment, `SPACE_BETWEEN` for title rows.
- **Gotcha**: `layoutAlign: STRETCH` is not reliably honored on create —
  pass explicit widths (parent inner width) instead of relying on stretch.
- Children of an auto-layout parent position automatically; no x/y needed.

## 5. Screens (pages)

- Desktop-first, min 1280 px; content column ~1040 px with 24 px padding;
  sidebar 240 px (fixed left, surface fill).
- Compose pages from **component instances**, never inline chrome:
  `Page/<Name>` frame → `Content` (VERTICAL) + `Sidebar/<Page>` and
  `TopBar` instances placed as overlays (see §3). Content = TopBar space +
  section rows + lists. TaskDetail and SyncLog headers are specialized and
  stay custom.
- Keep a **`DesignSystem` library board** (single auto-layout frame holding
  labeled section rows of component *instances*). Never hand-place
  components in a loose grid — Auto Layout rows prevent overlap and let the
  board stay a reliable spec sheet. New components are added as instances
  there on every build.
- Paint every container: frames default to a **white fill**. Use the page
  `bg/primary` for the page, `bg/surface` for cards/sidebar, and
  transparent (SOLID, opacity 0) for pure layout wrappers, or the design
  shows white blocks on dark themes.
- Dark themes: `bg/primary #0D1117`, `bg/surface #161B22`,
  `border/default #30363D`, `text/primary #E6EDF3`, `text/secondary #8B949E`,
  accents `color/*` (blue #58A6FF, green #3FB950, yellow #D29922,
  red #F85149, purple #8957E5).

## 6. Verification gates (before "done")

1. `get_page_children` — expected pages/components exist with correct names.
2. `get_design_context` on a representative page — fills use token values,
   Auto Layout present, no white-fill wrappers, children nested correctly.
   Every page must contain a header (TopBar instance or named specialized
   header) as its topmost content element.
3. `get_components` — library components registered, including
   `Component/Sidebar/<Page>` variants and `Component/TopBar` (TopBar must
   be 992 wide — content-sized chrome is a fail).
4. `get_screenshot` of the flagship page — visually confirm.
5. `DesignSystem` board holds auto-layout instances of every component
   (no loose overlapping components on canvas).
6. `undo` policy: revert any accidental write from the server stack.
7. If the bridge peer is not connected (plugin not open in Figma), reads
   fail with `NO_PLUGIN` — never fake results; report the blocker.

## 7. Limits (out of scope for this bridge)

- Creating variables/styles/variant sets/prototype wiring
  (`COMPONENT_SET` unavailable — state "variants" are separate components).
- Resizing or renaming an existing node (`create_*` sizing is final;
  create at the final size, e.g. sidebar components at page height).
- Image fills from URLs (`IMAGE` needs a Figma imageHash) and MP4 exports.
- Reordering children of an Auto Layout frame (append-only) — hence chrome
  instances are placed as canvas overlays instead of appended.
- `get_selection(nodeId)` without an active selection.
- Codegen (`to_react`/`to_vue`/`to_html`) maps Auto Layout + variable
  bindings; verify outputs against the actual nodes.
