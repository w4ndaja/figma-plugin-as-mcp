# Development — FreeMCP for Figma

How to change the code: prerequisites, build/test workflow, the esbuild
bundles, adding a new MCP tool end to end, and the Figma plugin sandbox
constraints that shape every design decision. Companion pieces:
[`ARCHITECTURE.md`](./ARCHITECTURE.md) (deep technical reference),
[`TOOLCHAIN.md`](./TOOLCHAIN.md) (connected agent tooling — codebase-memory
MCP, LSP provider, obscura, routing skill) and
[`../README.md`](../README.md) (entry point, quickstart, tool reference).

## 1. Prerequisites

- **Node ≥ 20** (the server bundle targets `node20`).
- **npm workspaces** — `packages/contracts`, `packages/server`, `packages/plugin`.
- **Figma desktop app** to actually test plugin behavior (the plugin sandbox
  cannot be exercised headlessly).

Everything lives in the repo — install once:

```bash
npm install
```

## 2. Repo layout

```
packages/
├── contracts/   # Types-only, shared: DesignContext, bridge frames, Zod tool schemas
│   └── src/
│       ├── messages.ts        # Frame envelope + PROTOCOL_VERSION + DEFAULT_PORT
│       ├── tool-schemas.ts    # Zod schemas — the single source of truth for tool params
│       ├── design-context.ts  # DesignContext, Paint, AutoLayout, Effect types
│       └── index.ts
├── server/      # MCP server (STDIO) + HTTP long-poll bridge host + codegen + undo
│   ├── esbuild.mjs            # node ESM bundle → dist/index.js
│   └── src/
│       ├── index.ts           # entry: McpServer + transport + installOfflineGuard
│       ├── bridge/host.ts     # BridgeHost: queue, waiters, pending, dispatch, flush
│       ├── bridge/router.ts   # Router: dispatch, write serialization, undo
│       ├── state/stack.ts     # CommandStack (undo FIFO, cap 50)
│       ├── state/log.ts       # installOfflineGuard + OpLog
│       ├── tools/helpers.ts   # register() + handle() → MCP result envelope
│       ├── tools/read.ts      # 8 read tools
│       ├── tools/write.ts     # write tools, withConsent, batch_run, undo
│       └── codegen/           # mappers.ts (El tree) + react/vue/html renderers
│   └── test/                  # Vitest unit tests (bridge, router, undo, codegen, codec, schemas)
└── plugin/      # Figma plugin: outbound long-poll client + Plugin API logic
    ├── esbuild.mjs            # browser IIFE bundle → dist/main.js
    ├── manifest.json          # plugin manifest + networkAccess.allowedDomains
    └── src/
        ├── main.ts            # entry, STATUS_HTML panel, dispatch switch, focus()
        ├── bridge/client.ts   # BridgeClient long-poll loop
        └── figma/
            ├── read.ts        # DesignSourceNode + normalizeNode (pure)
            ├── write.ts       # executeWrite switch over the write ops
            └── variables.ts   # getVariables / getStyles / getComponents
```

## 3. Build / test / typecheck workflow

```bash
npm test                # Vitest unit tests (contracts codec, schemas, bridge, router, undo, codegen)
npm run typecheck       # tsc --noEmit, strict
npm run build:server    # esbuild → packages/server/dist/index.js (npx-runnable)
npm run build:plugin    # esbuild → packages/plugin/dist/main.js (IIFE for the sandbox)
npm run start:server    # tsx dev run of the MCP server + bridge (no rebuild needed)
```

**Both bundles are esbuild.** The server bundle is ESM for Node 20 with a
shebang, with `@modelcontextprotocol/sdk` and `zod` kept external (resolved
from `node_modules` at runtime):

```js
// packages/server/esbuild.mjs
await build({
  entryPoints: [resolve(root, "src/index.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: resolve(root, "dist/index.js"),
  banner: { js: "#!/usr/bin/env node" },
  external: ["@modelcontextprotocol/sdk", "zod"],
});
```

The plugin bundle is a **browser IIFE** (the Figma sandbox loads a plain JS
file, no module system). If you add a dependency that the plugin needs at
runtime, it is bundled in — but keep the plugin dependency-free; a bundled
runtime keeps the sandbox footprint small and avoids surprises. Contracts is
types + Zod only and is **not** shared at runtime between server and plugin
(different build targets); each bundle compiles in the small surface it needs.

## 4. Adding a new MCP tool — end to end

Tools are a contract first, then a server dispatch, then a plugin execution.
The steps below are the complete path. (Also see the ponytail rule: a new tool
is usually a few lines in each place — the schema is the biggest chunk.)

### 4.1 Schema in contracts (`packages/contracts/src/tool-schemas.ts`)

This file is the **single source of truth** for every tool's params. Follow
the existing composition pattern — a `*Base` schema plus a `confirm` extension
for write tools:

```ts
export const CreateFrameBase = z.object({
  name: z.string().optional(),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  layout: AutoLayout.optional(),
  parent: z.string().optional(),
  // ...
});
export const CreateFrameParams = CreateFrameBase.extend({ confirm: z.boolean() });
```

- Add the params schema and export it from the `index.ts`.
- Add the tool name to `TOOL_DESCRIPTIONS` (a `name → description` map used to
  register the tool with the MCP SDK).
- If it is a write tool, add the name to `WRITE_TOOL_NAMES` — that is what
  makes the server wrap it in `withConsent` automatically.

### 4.2 Server registration (`packages/server/src/tools/`)

- **Read tools** — add a `registerMyTool(server)` function in `tools/read.ts`
  that calls the shared `register()` helper from `helpers.ts`; the handler
  builds params, calls `router.call(tool, params)`, and wraps the result with
  `handle()`.
- **Write tools** — add the op name to the auto-registration loop in
  `tools/write.ts` (it iterates `WRITE_TOOL_NAMES`). The plugin implements the
  actual execution; the server just validates, enqueues, and awaits.
- Wire the new registration function into `index.ts` alongside the others.

### 4.3 Router write queue (`packages/server/src/bridge/router.ts`)

- Writes are **serialized** through `writeQueue` so ops never interleave.
- If the tool mutates state that `undo` should restore, capture a `prior`
  snapshot in the plugin result and add the tool name to the undo
  whitelist so `reverse()` will re-invoke it with the prior params (see 4.5).

### 4.4 Plugin execution (`packages/plugin/src/figma/write.ts` + `main.ts`)

- Add a case to the `executeWrite` switch in `write.ts` (or a branch in the
  `main.ts` dispatch for reads).
- Throwing an `Error` with a `.code` and optional `.suggestion` produces a
  structured `result.error` frame — never throw a bare string.
- If the op creates nodes, return `{ createdIds }` in the data so `undo` and
  the viewport `focus()` work; if it clones, return `{ cloneId }`; if it
  mutates, return `{ prior }`.

### 4.5 Undo (`packages/server/src/state/stack.ts` + `router.ts`)

Every executed write pushes an `UndoEntry`. `reverse(entry)` uses three
strategies in order:

1. `createdIds` / `cloneId` → `delete_node` (reverses creates, duplicates,
   instances, batches).
2. `prior` snapshot (for `apply_fill`, `set_auto_layout`, `set_variable`,
   `apply_style`, `set_constraints`, `set_effect`) → re-invoke the same tool
   with the captured prior params.
3. `delete_node` → `UNDO_UNSUPPORTED` warning (deletion is not restorable).

For a new state-changing write tool, capture `prior` and add it to the
whitelist; undo comes for free.

### 4.6 Tests

Add a focused Vitest test where it fits:

- **Pure logic** (schemas, codec, mappers, `normalizeNode`) — `test/*.test.ts`
  in the relevant package; no Figma global needed.
- **Bridge/router** — `packages/server/test/bridge.test.ts` style: register a
  peer, dispatch, post a result, assert the promise resolves/rejects.
- **Codegen** — `packages/server/test/codegen.test.ts` asserts on the rendered
  string.

`npm test` should stay green and free of the "unhandled error" warning. That
warning is a test-ordering trap: if a test `await`s `postResult(...)` before
attaching `.rejects` to the dispatch promise, Node flags the rejection as
unhandled. Attach the assertion first, then post the result (see
`bridge.test.ts` "rejects with plugin error…").

## 5. Figma plugin sandbox constraints

These are non-negotiable realities of the plugin runtime — every surprising
design choice in this codebase traces back to one of them:

- **No `WebSocket` global.** The sandbox exposes `fetch` but not WebSocket.
  That is why the transport is **HTTP long-poll** (`POST /register`,
  `GET /next` held open, `POST /result`) instead of a socket. Do not introduce
  a WebSocket-based transport.
- **Cross-origin POSTs must be preflight-free.** The server replies
  `Access-Control-Allow-Origin: *` and bodies are sent as `text/plain`, so
  POSTs are "simple" requests with no `OPTIONS` preflight. Keep bodies
  `text/plain`.
- **`networkAccess.allowedDomains`** (`manifest.json`) must permit the loopback
  host (`["*"]` currently). If you tighten it, the plugin will lose the ability
  to reach `127.0.0.1` — the whole bridge dies.
- **Text writes need a loaded font.** Call `figma.loadFontAsync` before setting
  `fontName`/`characters` (see `createTextOp` in `write.ts`).
- **No `getLocalComponents()` API.** Component inventory must come from
  `figma.root.findAllWithCriteria({ types: ["COMPONENT", "COMPONENT_SET"] })`.
- **IMAGE fills need a `imageHash`, not a URL.** That is why `apply_fill`
  rejects IMAGE fills with `UNSUPPORTED_FILL` — a remote URL cannot produce a
  hash inside the sandbox.
- **`setCurrentPageAsync`** is required to change pages; direct assignment of
  `figma.currentPage` is not supported. `loadAllPagesAsync` / `createImageAsync`
  / `setPluginData` are likewise not supported — do not use them.
- **Viewport feedback.** After a write that creates nodes, `focus()` calls
  `figma.viewport.scrollAndZoomIntoView` on the created ids so the user sees
  the change.

## 6. Conventions

- **Error envelope** — every tool result is
  `{ ok: true, data } | { ok: false, error: { code, message, suggestion? } }`.
  MCP responses serialize this as a JSON string in the text content and set
  `isError` when `!ok`. Structured `code`s (e.g. `NO_PLUGIN`,
  `CONSENT_REQUIRED`, `NODE_NOT_FOUND`) let agents branch; `suggestion` carries
  a fixable hint (FR-405).
- **Consent gate (FR-504)** — write tools only proceed when
  `params.confirm === true`, enforced by `withConsent` at the server layer.
  The plugin never re-prompts for a single consented `batch_run`.
- **No comments in code unless the why is non-obvious** — well-named
  identifiers carry the what.
- **Ponytail** — prefer the smallest change that works; reuse the shared
  helpers before writing new ones; mark deliberate simplifications with a
  `ponytail:` comment.

## 7. Protocol versioning

`PROTOCOL_VERSION` (in `packages/contracts/src/messages.ts`) must be bumped for
any **breaking** frame change. The codec (`encode`/`decode`) rejects unknown
versions and frames missing `id`/`type`. Keep the server and plugin bundles in
lockstep on the same version — they are released together.

## 8. Config surface

- `FREEMCP_PORT` (default `3700`) — the **server** port. The **plugin's target
  port is compiled in** via `DEFAULT_PORT` in
  `packages/contracts/src/messages.ts`, so changing the port requires
  rebuilding the plugin with the matching constant.

## 9. Troubleshooting developer issues

| Symptom | Cause / fix |
|---------|-------------|
| Plugin can't reach the server | Server not running, or plugin built against a different port; start the server first, verify `FREEMCP_PORT` matches `DEFAULT_PORT`. |
| `Cannot write headers after they are sent` | The double-reply race. The guard is `res.writableEnded` in `host.ts` `reply()` plus waiter cleanup; the regression test lives in `packages/server/test/repro.test.ts`. |
| `Vitest caught 1 unhandled error` | Test-ordering: attach `.rejects` before `await postResult(...)` (see §4.6). |
| Write silently rejected | Forgot `confirm: true` — returns `CONSENT_REQUIRED` by design (FR-504). |
| Text op fails | Font not loaded — `loadFontAsync` runs automatically in `createTextOp`; if you bypass it, load the font first. |
