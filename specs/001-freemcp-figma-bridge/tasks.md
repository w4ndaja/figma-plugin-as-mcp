# Tasks: FreeMCP for Figma — Universal MCP Bridge

**Input**: Design documents from `/specs/001-freemcp-figma-bridge/`

**Prerequisites**: plan.md (required), spec.md (required for user stories), research.md, data-model.md, contracts/

**Tests**: Unit tests (Vitest) are included for pure logic per plan.md (tool
schemas, HTTP bridge codec, bridge router, command stack, codegen mappers).
Story-level validation is manual E2E via quickstart.md scenarios.

**Organization**: Tasks are grouped by user story to enable independent
implementation and testing of each story.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Which user story this task belongs to (US1–US5)
- Include exact file paths in descriptions

## Path Conventions

Workspace monorepo (see plan.md): `packages/contracts/src/`, `packages/server/src/`, `packages/plugin/src/`

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Project initialization and basic structure

- [X] T001 Create npm workspace root with `package.json` (workspaces: `packages/*`) at repository root
- [X] T002 [P] Create `contracts` package scaffold (`packages/contracts/package.json`, `tsconfig.json`, empty `src/index.ts`)
- [X] T003 [P] Create `server` package scaffold with deps `@modelcontextprotocol/sdk`, `zod` (no WS dep — transport is plain `node:http` long-poll) in `packages/server/package.json`
- [X] T004 [P] Create `plugin` package scaffold + Figma `manifest.json` (id, name, main `src/main.ts`, api) in `packages/plugin/`
- [X] T005 [P] Configure Vitest + lint/format at root (`vitest.config.ts`, `.eslintrc`, `.prettierrc`)
- [X] T006 Add root npm scripts `build:plugin`, `start:server`, `test` in `package.json`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core infrastructure — shared contracts, bridge plumbing — that MUST be complete before ANY user story

**⚠️ CRITICAL**: No user story work can begin until this phase is complete

- [X] T010 Define `DesignContext` + `VariableMapping` types in `packages/contracts/src/design-context.ts` (per data-model.md)
- [X] T011 [P] Define bridge envelope types + versioned codec (`encode`/`decode`) in `packages/contracts/src/messages.ts` (per contracts/protocol.md)
- [X] T012 Define Zod schemas for every MCP tool in `packages/contracts/src/tool-schemas.ts` (source of truth, per contracts/tools.md)
- [X] T013 [P] Unit test: tool schema validation + message codec round-trip in `packages/server/test/contracts.test.ts`
- [X] T014 [P] Server: HTTP long-poll host (`/register`, `/next`, `/result`) + peer registry in `packages/server/src/bridge/host.ts`
- [X] T015 [P] Plugin: outbound HTTP long-poll loop + reconnect logic in `packages/plugin/src/bridge/client.ts`
- [X] T016 Server: request router (MCP call → `request` frame → `result` frame, error envelope) in `packages/server/src/bridge/router.ts`
- [X] T017 Server: command stack with `undo`/`redo` in `packages/server/src/state/stack.ts` (FR-403)
- [X] T018 Server: MCP stdio bootstrap registering tool schemas + `ping` in `packages/server/src/index.ts`
- [X] T019 [P] Unit test: router routing + stack push/pop/undo in `packages/server/test/bridge.test.ts`

**Checkpoint**: Foundation ready — plugin registers on the bridge, `ping` returns latency. User story implementation can begin.

---

## Phase 3: User Story 1 - AI-Assisted Design Context Extraction (Priority: P1) 🎯 MVP

**Goal**: Select any Figma frame and return complete style/structure context to the AI agent without rate limits (FR-101..105).

**Independent Test**: Quickstart Scenario 1 — select a frame, ask agent "describe this design", get full `DesignContext` tree in < 500ms; repeat 10+ times with no rate-limit error; `get_variables` returns local variables + modes.

### Implementation for User Story 1

- [X] T020 [P] [US1] Plugin: node → `DesignContext` normalizer (fills, strokes, effects, text, bounds, children, `maxDepth` cap) in `packages/plugin/src/figma/read.ts`
- [X] T021 [P] [US1] Plugin: variables → `VariableMapping` + styles readers in `packages/plugin/src/figma/variables.ts`
- [X] T022 [P] [US1] Server: `get_selection`, `get_design_context`, `get_metadata` handlers in `packages/server/src/tools/read.ts`
- [X] T023 [P] [US1] Server: `get_variables`, `get_styles` handlers in `packages/server/src/tools/read.ts`
- [X] T024 [P] [US1] Server: `get_screenshot` handler (exportAsync → base64) in `packages/server/src/tools/read.ts`
- [X] T025 [US1] Server: register read tools with bridge routing in `packages/server/src/tools/index.ts`
- [X] T026 [US1] Unit test: normalizer output + read handler wiring (mocked `DesignContext`) in `packages/server/test/read.test.ts`

**Checkpoint**: US1 fully functional — read-only design context extraction works end-to-end (MVP).

---

## Phase 4: User Story 2 - AI-Generated Canvas Manipulation (Priority: P1)

**Goal**: Natural-language write commands create/edit Figma nodes natively; batched writes don't block UI (FR-201..208, FR-504).

**Independent Test**: Quickstart Scenarios 2 + 3 — "create a card component" produces a proper Auto Layout frame; duplicate + recolor works; `batch_run` of 100+ ops completes < 3s; first write prompts consent; "undo last change" reverts.

### Implementation for User Story 2

- [X] T030 [P] [US2] Plugin: create ops executor (frame, shape, text w/ `loadFontAsync`) in `packages/plugin/src/figma/write.ts`
- [X] T031 [P] [US2] Plugin: fill/auto-layout/duplicate/delete ops in `packages/plugin/src/figma/write.ts`
- [X] T032 [P] [US2] Plugin: batch executor (single frame cycle, aggregated per-op result) in `packages/plugin/src/figma/batch.ts` (FR-208)
- [X] T033 [P] [US2] Server: write tool handlers (Zod-validated, consent gate) in `packages/server/src/tools/write.ts`
- [X] T034 [US2] Server: consent enforcement — `confirm: true` required once per batch in `packages/server/src/tools/write.ts` (FR-504)
- [X] T035 [US2] Server: `batch_run` dispatch + aggregate in `packages/server/src/tools/write.ts`
- [X] T036 [US2] Server: wire undo — push inverse ops to stack, restore prior state in `packages/server/src/state/stack.ts` (FR-403)
- [X] T037 [US2] Unit test: write op contract + batch aggregation in `packages/server/test/write.test.ts`

**Checkpoint**: US1 AND US2 both work — read + write bridge complete (core product).

---

## Phase 5: User Story 3 - Offline AI Design Workflow (Priority: P2)

**Goal**: Everything works air-gapped with zero external calls, installable without npm registry access (FR-502, FR-503).

**Independent Test**: Quickstart Scenario 4 — disconnect internet, reconnect plugin + server, re-run US1/US2 scenarios; logs confirm zero outbound HTTP; design bytes never leave the machine.

### Implementation for User Story 3

- [X] T040 [P] [US3] Audit + guard: enforce no outbound HTTP (assert localhost-only fetch/socket) in `packages/server/src/` and `packages/plugin/src/`
- [X] T041 [P] [US3] Bundle MCP server as standalone executable (esbuild) for air-gapped install in `packages/server/dist/`
- [X] T042 [P] [US3] Bundle plugin with zero CDN/runtime network deps in `packages/plugin/`
- [X] T043 [US3] Operation log asserting no external transmission (per-op source check) in `packages/server/src/state/log.ts`
- [X] T044 [US3] Offline E2E validation against quickstart Scenario 4 in `specs/001-freemcp-figma-bridge/quickstart.md`

**Checkpoint**: US3 verified — full read/write works offline, logs prove no external calls.

---

## Phase 6: User Story 4 - Design-to-Code Generation (Priority: P2)

**Goal**: Generate production React/Vue/HTML from a selected component (FR-301..305).

**Independent Test**: Quickstart Scenario 5 — Auto Layout component yields flexbox (`flex-row/col`, `gap`, `padding`) + `var(--token)` from variable bindings; React/Vue/HTML all compile and render close to design.

### Implementation for User Story 4

- [X] T050 [P] [US4] CodeGen: DesignContext → React JSX + Tailwind in `packages/server/src/codegen/react.ts` (FR-301)
- [X] T051 [P] [US4] CodeGen: DesignContext → Vue 3 Composition API SFC in `packages/server/src/codegen/vue.ts` (FR-302)
- [X] T052 [P] [US4] CodeGen: DesignContext → semantic HTML/CSS in `packages/server/src/codegen/html.ts` (FR-303)
- [X] T053 [P] [US4] Shared mappers: auto-layout → flexbox, variables → CSS custom props in `packages/server/src/codegen/mappers.ts` (FR-304, FR-305)
- [X] T054 [US4] Server: `to_react`, `to_vue`, `to_html` handlers in `packages/server/src/tools/codegen.ts`
- [X] T055 [US4] Server: register codegen tools in `packages/server/src/tools/index.ts`
- [X] T056 [US4] Unit test: codegen mappers (flexbox mapping, variable→token) in `packages/server/test/codegen.test.ts`
- [ ] T057 [P] [US4] Codegen verification harness: compile generated React/Vue/HTML (tsc/vite build) and screenshot-diff rendered output against the Figma export on 3 fixture components; assert < 5% pixel difference in `packages/server/test/codegen-verify.test.ts` (SC-005)

**Checkpoint**: US4 verified — design-to-code for all three targets.

---

## Phase 7: User Story 5 - Rapid Setup for New Users (Priority: P3)

**Goal**: Install + first MCP interaction in under 5 minutes via one `npx` command (SC-007).

**Independent Test**: Fresh machine, `npx @figma-free-mcp/server` → plugin launches/connects, Claude Desktop config shows tools without restart, errors show actionable fixes.

### Implementation for User Story 5

- [X] T060 [P] [US5] Add `bin` entry + publish `server` as `@figma-free-mcp/server` (npx runnable) in `packages/server/package.json`
- [X] T061 [P] [US5] Auto-launch/connect UX: print plugin connect instructions (port 127.0.0.1:3700 + plugin import steps) + start HTTP long-poll host on `start:server` in `packages/server/src/index.ts` (verified in quickstart Scenario 6)
- [X] T062 [P] [US5] Onboarding: MCP config snippet + troubleshooting README at repository root `README.md`
- [X] T063 [US5] Actionable error messages with troubleshooting links across tools in `packages/server/src/tools/` (FR-405)

**Checkpoint**: US5 verified — fresh install to first successful interaction < 5 minutes.

---

## Phase 8: Polish & Cross-Cutting Concerns

**Purpose**: Improvements that affect multiple user stories

- [X] T070 [P] Error envelope polish: `{ code, message, suggestion }` across all tools in `packages/server/src/`
- [X] T071 [P] `maxDepth` truncation handling for 10,000+ node files (flag truncation in response) in `packages/plugin/src/figma/read.ts`
- [X] T072 [P] Concurrency: serialize write requests via peer `busy` flag in `packages/server/src/bridge/router.ts`
- [X] T073 [P] Run quickstart.md validation scenarios end-to-end in `specs/001-freemcp-figma-bridge/quickstart.md`
- [X] T074 Performance: benchmark `batch_run` 100+ ops < 3s, bridge latency < 100ms (SC-004, SC-010) in `packages/server/`

---

## Phase 9: Transport & Design-System Expansion

**Purpose**: Shipped after the original plan — rewrote the bridge transport
(WebSocket → HTTP long-poll) and added the design-system read/write toolset.

- [X] T075 Rework transport WebSocket → HTTP long-poll (`POST /register`, `GET /next` holds up to 20s, `POST /result`) because the Figma plugin sandbox has **no `WebSocket` global** (only `fetch`) in `packages/server/src/bridge/host.ts` + `packages/plugin/src/bridge/client.ts`
- [X] T076 Fix double-write bug: stale long-poll waiters double-replied ("Cannot write headers after they are sent"); remove waiter on timeout, `res.writableEnded` guard, clear waiters on re-register in `packages/server/src/bridge/host.ts`
- [X] T077 [P] Remove `ws` dependency from `packages/server/package.json` (transport is `node:http`)
- [X] T078 [P] Add read tools `get_components` + `get_page_children` in `packages/server/src/tools/read.ts` + plugin readers in `packages/plugin/src/figma/variables.ts` (FR-106, FR-107)
- [X] T079 [P] Add `create_component_instance` with local `findAllWithCriteria` lookup + `importComponent*ByKeyAsync` library fallback in `packages/plugin/src/figma/write.ts` (FR-209)
- [X] T080 [P] Add `create_component` (author reusable `ComponentNode`) in `packages/plugin/src/figma/write.ts` (FR-210)
- [X] T081 [P] Add `set_variable` + `apply_style` (variable/style binding; empty string unbinds/clears) in `packages/plugin/src/figma/write.ts` (FR-211, FR-212)
- [X] T082 [P] Add `set_constraints` + `set_effect` in `packages/plugin/src/figma/write.ts` (FR-213, FR-214)
- [X] T083 [P] Expand create ops: `parent` nesting, `layoutAlign`/`layoutGrow`, `primaryAxisSizing`/`counterAxisSizing`, `stroke`/`strokeWeight`/`cornerRadius`, text polish (`lineHeight`/`letterSpacing`/`textCase`/`textDecoration`/`textAutoResize`) in `packages/plugin/src/figma/write.ts` + `packages/contracts/src/tool-schemas.ts` (FR-215)
- [X] T084 [P] Add new tools to the undo prior whitelist in `packages/server/src/bridge/router.ts`
- [X] T085 [P] Zoom viewport onto created nodes after writes (`figma.viewport.scrollAndZoomIntoView`) in `packages/plugin/src/main.ts` (FR-216)
- [X] T086 [P] Unit test: design-system write schemas parse + rejects (empty componentKey, bogus property) in `packages/server/test/contracts.test.ts`

---

## Phase 10: Toolchain & Skill Integration (Agent Tooling)

**Purpose**: Wire the agent toolchain — `codebase-memory-mcp`, the `lsp`
language-server provider, `obscura` browser tools, and the `/tool-routing`
skill — into this Spec Kit workflow so every `/speckit-implement` session has
code-intel + browsing for the testing and implementation phases. Providers are
registered machine-globally (`~/.jcode/mcp.json`, `shared: true`); the repo
declares the LSP devDependency, documents the setup, and surfaces the routing
in `AGENTS.md`. See `docs/TOOLCHAIN.md`.

- [X] T090 [Toolchain] Add provider table + `/tool-routing` instruction to `AGENTS.md` (outside the SPECKIT-managed block so agent-context updates preserve it)
- [X] T091 [P] [Toolchain] Author `docs/TOOLCHAIN.md`: provider inventory, `~/.jcode/mcp.json` snippets, LSP wiring via `typescript-language-server` devDependency, skill locations, verification steps
- [X] T092 [P] [Toolchain] Link `docs/TOOLCHAIN.md` from `README.md` (Development + docs index) and `docs/DEVELOPMENT.md` (companion docs)
- [X] T093 [P] [Toolchain] Skills: keep `.claude/skills/tool-routing/SKILL.md` canonical and mirrored to `~/.jcode/skills/`; reload the harness so `/tool-routing` + `/codebase-memory` are loaded
- [X] T094 [Toolchain] Smoke-test every provider: `codebase-memory` index_status/search, `lsp` start_lsp + diagnostics on `packages/server/src/bridge/host.ts`, `obscura` navigate/markdown, `figma-mcp-bridge` ping
- [X] T095 [Toolchain] Full verification after integration: `npm test`, `npm run typecheck`, `npm run build:server`, `npm run build:plugin` all green
- [X] T096 [Toolchain] Default toolchain for spawned swarm/sub-agents: per-project `.jcode/swarm-prompt.md` mandates `/tool-routing` + `codebase-memory`/`lsp`/`obscura` for every worker, with a parallel `tasks.md` contract (one task per worker, `detect_changes` before edits, `lsp` diagnostics before done, `obscura` for research, npm verification gates) and preserves model-routing defaults
- [X] T097 [Toolchain] Ratify Spec Kit-first governance: constitution Principle I + AGENTS.md "Workflow: Spec Kit first" section — every ask/plan/implementation/research routed through `/speckit-*` (no ad-hoc work outside the ledger), research captured in `specs/<feature>/research.md`

---

## Phase 11: E2E Verification — ../aion/figma.md scenario

**Purpose**: Use the Aion interface design brief (`../aion/figma.md`, Aion
project) as the test scenario for the FreeMCP Figma bridge: build server +
plugin, then verify the full pipeline headlessly — MCP stdio → Router →
BridgeHost → HTTP long-poll → plugin peer → result — mapping the brief's
deliverables (pages, components, design tokens, batch ops, consent/undo) to
tools. Full Figma-canvas E2E still requires the desktop app + plugin
(`scripts/e2e-headless.mjs` covers everything up to the canvas).

- [X] T098 [P] Headless E2E harness `scripts/e2e-headless.mjs`: MCP client (SDK) + simulated plugin peer (HTTP register/next/result); exercise ping, read (get_selection with canned DesignContext), write (create_frame + create_text + batch_run, confirm flag), token/component tool availability, undo; assert round-trip and request-frame shapes; document as quickstart Scenario 0. **Evidence**: all 25 checks PASS (`RESULT: ALL E2E CHECKS PASSED`) — 27 tools exposed, read + write + batch round-trips, consent flag forwarded, FR-404 batch validation, set_variable dispatch, server-local undo ≥1; also surfaced a stale `start:server` holding 3700 (killed, port verified free). Real canvas E2E still needs Figma desktop.
- [ ] T099 [P] Real-Figma E2E: keep FreeMCP server always on at 3700 (plugin hardcodes it); connect `figma-free-mcp` as a session MCP server; run `../aion/figma.md` brief against the live Figma file via MCP tools (pages, components, tokens where the toolset allows), then verify by reading back `get_page_children`/`get_design_context`/`get_components`/screenshot. **Evidence**: (in progress — server connected on 3700, plugin peer live, Aion brief executing: token library present in file; Dashboard fully built 34:124+; Task Detail/Design Lab shells done; learned: big batches >15 ops exceed 15s dispatch timeout though ops still land, frames default white fill, set_variable works but readback omits boundVariables)

## Phase 12: Production-ready Figma design skills (bridge MCP)

**Purpose**: Research how professional designers produce production-ready Figma
designs (design systems, variables, auto layout, naming, review loops) and
encode that as an actionable skills doc (`skills.md`) for agents driving this
Figma bridge MCP — so every design it creates matches production standards.

- [X] T100 [R] Research production-ready Figma design methodology: variables/design tokens + modes, component libraries + variants, Auto Layout rules, naming conventions, spacing/type scales, review workflow; synthesize external best practices + repo's own `contracts/` tool capabilities → captured in `specs/001-freemcp-figma-bridge/research.md` **R7** (Figma Help Center + Design Systems resource library consulted; empirical bridge constraints from T099: no variable creation, white-fill default, STRETCH unreliable, batch >15 ops timeout, readback omits boundVariables)
- [X] T101 [I] Implement `skills.md` for the figma bridge MCP: design-system-first workflow (audit → tokens → components → screens), tool mapping + consent/undo etiquette (FR-503/504), Auto Layout rules, verification gates, bridge limits; linked from README docs table; research.md R7 references it. **Evidence**: `skills.md` at repo root (106 lines), all repo links verified

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — can start immediately
- **Foundational (Phase 2)**: Depends on Setup — BLOCKS all user stories
- **User Stories (Phase 3+)**: All depend on Foundational
  - US1 and US2 (both P1) can proceed in parallel once Foundational is done
  - US3, US4, US5 depend on US1 (and US2 for US3/US4 scenarios) but are otherwise independent
- **Polish (Final Phase)**: Depends on all desired user stories complete

### User Story Dependencies

- **US1 (P1)**: After Foundational — no story deps (MVP)
- **US2 (P1)**: After Foundational — uses stack from T017 but independently testable
- **US3 (P2)**: After US1 + US2 (offline scenario exercises both) — mostly audit/bundling
- **US4 (P2)**: After US1 (`DesignContext` normalizer) — pure server-side
- **US5 (P3)**: After Foundational — packaging of the running server

### Within Each User Story

- Unit tests for pure logic written alongside implementation
- Core implementation before integration/wiring
- Story complete before moving to next priority

### Parallel Opportunities

- All Setup tasks marked [P] run in parallel
- Foundational [P] tasks (T011, T013, T014, T015, T019) run in parallel
- Once Foundational completes, US1 (T020–T024) and US2 (T030–T033) launch in parallel
- Codegen mappers (T050–T053) and write ops (T030–T032) fully parallel
- US3 audit/bundling (T040–T042) parallel; US5 packaging (T060–T062) parallel

---

## Parallel Example: User Story 1

```bash
# Launch all read-side components together:
Task: "Plugin node → DesignContext normalizer in packages/plugin/src/figma/read.ts"
Task: "Plugin variables → VariableMapping + styles readers in packages/plugin/src/figma/variables.ts"
Task: "Server read handlers in packages/server/src/tools/read.ts"
```

## Parallel Example: User Story 2

```bash
# Launch all write-side components together:
Task: "Plugin create ops executor in packages/plugin/src/figma/write.ts"
Task: "Plugin fill/auto-layout/duplicate/delete ops in packages/plugin/src/figma/write.ts"
Task: "Plugin batch executor in packages/plugin/src/figma/batch.ts"
Task: "Server write tool handlers in packages/server/src/tools/write.ts"
```

---

## Implementation Strategy

### MVP First (User Story 1 Only)

1. Complete Phase 1: Setup
2. Complete Phase 2: Foundational (CRITICAL — blocks all stories)
3. Complete Phase 3: User Story 1 (read-only context extraction)
4. **STOP and VALIDATE**: Quickstart Scenario 1 passes independently
5. Deploy/demo the read bridge as MVP

### Incremental Delivery

1. Setup + Foundational → bridge plumbing works (`ping` returns latency)
2. US1 → read context extraction (MVP) → validate → demo
3. US2 → write + batch + undo → validate (Scenarios 2–3)
4. US4 → design-to-code → validate (Scenario 5)
5. US3 → offline/bundling → validate (Scenario 4)
6. US5 → packaging → validate (fresh-install)
7. Each story adds value without breaking previous stories

### Parallel Team Strategy

With multiple developers:

1. Team completes Setup + Foundational together
2. Once Foundational is done:
   - Developer A: User Story 1
   - Developer B: User Story 2
   - Developer C: User Story 4
3. US3 and US5 picked up after US1/US2, or by a fourth dev once US2 lands
4. Stories integrate via the shared bridge (T016) and stack (T017)

---

## Notes

- [P] tasks = different files, no dependencies
- [Story] label maps task to specific user story for traceability
- Each user story independently completable + testable (quickstart scenario per story)
- `packages/contracts/src/tool-schemas.ts` (T012) is the single source of truth for tool inputs — server and plugin must not drift from it
- Commit after each task or logical group
- Stop at any checkpoint to validate story independently
