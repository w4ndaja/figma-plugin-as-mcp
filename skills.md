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

## 3. Components before screens

- Build the library first with `create_component`: Button, Card, Toast,
  Sidebar, CommandPalette, etc. Components get Auto Layout + token-bound
  fills, children attach via `parent`.
- Name per convention (matches the Aion brief):
  `Component/ComponentName[/State]`, `Page/PageName`, `Token/Category/Name`.
- States/variants: the toolset has no variant builder — represent states
  with duplicates + overrides (`duplicate_node`, `apply_fill`, text
  changes) and note it in the changelog.
- Reuse library components on screens with `create_component_instance`
  (componentKey from `get_components`) instead of rebuilding frames.

## 4. Auto Layout discipline

- One direction per container (`HORIZONTAL`/`VERTICAL`), spacing from the
  token scale, explicit `padding` (4px grid), `primaryAxisAlignItems` /
  `counterAxisAlignItems` for alignment, `SPACE_BETWEEN` for title rows.
- **Gotcha**: `layoutAlign: STRETCH` is not reliably honored on create —
  pass explicit widths (parent inner width) instead of relying on stretch.
- Children of an auto-layout parent position automatically; no x/y needed.

## 5. Screens (pages)

- Desktop-first, min 1280 px; content column ~1040 px with 24 px padding;
  sidebar 240 px (fixed left, surface fill, 1 px border).
- Structure: `Page/<Name>` frame (HORIZONTAL) → `Sidebar` (VERTICAL) +
  `Content` (VERTICAL); content = title row + section rows + lists.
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
3. `get_components` — library components registered.
4. `get_screenshot` of the flagship page — visually confirm.
5. `undo` policy: revert any accidental write from the server stack.
6. If the bridge peer is not connected (plugin not open in Figma), reads
   fail with `NO_PLUGIN` — never fake results; report the blocker.

## 7. Limits (out of scope for this bridge)

- Creating variables/styles/variant sets/prototype wiring.
- Image fills from URLs (`IMAGE` needs a Figma imageHash) and MP4 exports.
- `get_selection(nodeId)` without an active selection.
- Codegen (`to_react`/`to_vue`/`to_html`) maps Auto Layout + variable
  bindings; verify outputs against the actual nodes.
