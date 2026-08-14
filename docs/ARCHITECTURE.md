# Architecture — FreeMCP for Figma

Deep technical reference for the implemented system. Companion pieces:
[`DEVELOPMENT.md`](./DEVELOPMENT.md) (how to change the code) and
[`specs/001-freemcp-figma-bridge/`](../specs/001-freemcp-figma-bridge/spec.md)
(the feature spec, FRs, success criteria).

## 1. System overview

A local MCP server and a Figma plugin exchange JSON frames over a loopback HTTP
**long-poll** bridge. The MCP server is the STDIO side an AI agent launches; the
plugin is the native Figma side that executes the Plugin API.

```
┌──────────────┐   MCP/STDIO (JSON-RPC)   ┌───────────────────────────────┐   HTTP long-poll   ┌──────────────────┐
│  AI client   │ ◀──────────────────────▶ │  packages/server (Node 20)     │ ◀────────────────▶ │  Figma plugin     │
│              │   tool calls & results   │  McpServer (SDK)               │   /register       │  (plugin sandbox) │
│              │                          │  └ BridgeHost (127.0.0.1:3700) │   /next  /result  │  BridgeClient     │
│              │                          │  └ Router + CommandStack       │                    │  figma/ read·write│
└──────────────┘                          └───────────────────────────────┘                    └──────────────────┘
```

Three packages (npm workspaces):

| Package | Role | Runtime | Key files |
|---------|------|---------|-----------|
| `contracts` | Types-only, shared by both sides — the protocol's single source of truth | — (types + Zod only) | `messages.ts`, `tool-schemas.ts`, `design-context.ts`, `index.ts` |
| `server` | MCP server + bridge host + codegen + command stack | Node ≥ 20, esbuild bundle | `src/index.ts`, `src/bridge/host.ts`, `src/bridge/router.ts`, `src/state/*`, `src/codegen/*`, `src/tools/*` |
| `plugin` | Figma plugin: outbound client + all Plugin API logic | Figma plugin sandbox, esbuild IIFE | `src/main.ts`, `src/bridge/client.ts`, `src/figma/{read,write,variables,batch}.ts` |

**Why contracts exists**: both sides must agree on the `DesignContext` shape,
the bridge frame envelope, and the Zod tool schemas. Sharing one source prevents
drift. The server and plugin cannot share runtime code (different build
targets — Node vs sandbox), so contracts is types + validation only.

## 2. The transport: HTTP long-poll

The Figma plugin sandbox exposes `fetch` but **no `WebSocket` global**, so a
WebSocket transport is impossible. Instead the bridge uses three plain HTTP
endpoints on `127.0.0.1`:

| Endpoint | Direction | Behavior |
|----------|-----------|----------|
| `POST /register` | plugin → server | Handshake. Sends `{type:"register", name, capabilities}`; server replies `{type:"registered", peerId, protocolVersion}`. Re-registering clears any stale waiters from a previous connection. |
| `GET /next` | plugin → server | Long-poll for the next command. Answered immediately if one is queued; otherwise held up to `LONGPOLL_MS` (20s) and answered `204` on idle so the plugin re-polls. |
| `POST /result` | plugin → server | Delivers a completed command `{type:"result", requestId, ok, data|error}`. |

CORS is open (`Access-Control-Allow-Origin: *`) and request bodies are sent as
`text/plain` so the cross-origin POSTs are "simple" requests with **no CORS
preflight**. The server binds to `127.0.0.1` only.

### Frame envelope (`packages/contracts/src/messages.ts`)

Every frame is `{ version: 1, id: string, type: T, ... }` (types:
`register | registered | request | result | error | disconnect`). `encode`/
`decode` are the versioned codec; `decode` rejects unknown versions and frames
missing `id`/`type`. Bumping `PROTOCOL_VERSION` is required for any breaking
frame change.

### BridgeHost internals (`packages/server/src/bridge/host.ts`)

- **`queue: RequestMessage[]`** — commands waiting to be delivered.
- **`waiters: Waiter[]`** — held-open `/next` responses.
- **`pending: Map<requestId, Pending>`** — dispatch promises awaiting a `result`
  (with a per-request `timeoutMs` timer, default 15s).
- **`flush()`** — pairs a queued request with a waiter: clears the waiter timer
  and answers the poll with the encoded request.
- **`dispatch(requestId, tool, params, confirm)`** — throws `NO_PLUGIN` if no
  peer is registered, else enqueues the request and flushes.
- **Double-write guard** — a waiter is removed from the array when its 20s timer
  fires, `onRegister` clears all waiters on re-register, and `reply()` returns
  early if `res.writableEnded`. Together these guarantee one request is never
  answered twice (the historical "Cannot write headers after they are sent"
  bug — regression-tested in `test/repro.test.ts`).

## 3. Request lifecycle

A single MCP tool call end to end:

```text
AI client
  │  "create_frame {…confirm:true}"
  ▼
McpServer (SDK) ── registerTool("create_frame") handler ──▶ tools/write.ts
  │  withConsent: params.confirm === true ?   (else CONSENT_REQUIRED error)
  ▼
Router.call(tool, params, confirm)                       bridge/router.ts
  │  write → chained onto writeQueue (serialized)
  ▼
BridgeHost.dispatch(requestId, tool, params, confirm)    bridge/host.ts
  │  queue.push(request) → flush() → answers a held /next waiter with the frame
  ▼
Figma plugin BridgeClient.loop()                         plugin/src/bridge/client.ts
  │  decode request → setRequestHandler
  ▼
plugin main.ts dispatch(tool, params)                    plugin/src/main.ts
  │  read:  figma/read.ts · variables.ts
  │  write: figma/write.ts executeWrite() → focus() (viewport zoom on created nodes)
  │  batch: figma/batch.ts batchWrite()
  ▼
POST /result { requestId, ok, data|error }
  ▼
BridgeHost.onResult → resolves/rejects the matching pending → Router returns
  { ok:true, data } | { ok:false, error:{code,message,suggestion} }
  ▼
helpers.handle() → MCP result { isError, content: [{type:"text", text: JSON.stringify(result)}] }
```

### Consent (FR-504)

`tools/write.ts` wraps every write handler in `withConsent`: the call proceeds
only if `params.confirm === true`, otherwise it returns
`{ ok:false, error: { code:"CONSENT_REQUIRED", suggestion:"Pass confirm: true…" } }`.
Consent is granted once per intent at the MCP layer — the plugin never
re-prompts for a single `batch_run`.

### Concurrency (single-user)

`Router` serializes writes through a promise chain (`writeQueue`), so a
`batch_run` never interleaves with another write. Reads run in parallel. Only
one plugin peer is supported at a time; a re-register replaces the peer.

## 4. Write ops & undo

### Write executor (`packages/plugin/src/figma/write.ts`)

`executeWrite(tool, params)` is a switch over the 13 write tools. Design notes:

- `attach(node, parentId)` nests a created node under a `parent` (FR-215);
  container types are validated, otherwise `BAD_PARENT`.
- `paintToFigma` converts SOLID and GRADIENT fills to Plugin API fills.
  **IMAGE fills are rejected on write** (`UNSUPPORTED_FILL`) — they need a
  Figma `imageHash`, which a URL cannot provide.
- `applyLayout` maps the `AutoLayout` value object onto the frame's layout
  fields; `applyStroke` sets `strokes`/`strokeWeight`/`cornerRadius`.
- `createTextOp` calls `figma.loadFontAsync` before setting `fontName` (a
  text-write prerequisite), plus text polish (line height, letter-spacing,
  case, decoration, auto-resize).
- `create_component_instance` (FR-209): finds the component by `key` locally
  via `figma.root.findAllWithCriteria({types:["COMPONENT","COMPONENT_SET"]})`,
  falls back to `importComponentByKeyAsync` / `importComponentSetByKeyAsync`
  for published libraries, then instantiates
  (`ComponentNode.createInstance()` or a set's `defaultVariant.createInstance()`).
  There is **no `getLocalComponents()` API** in the Plugin API — inventory must
  come from `findAllWithCriteria`.
- Each op returns undo metadata: `{ createdIds }` for creates, `{ cloneId }`
  for duplicates, `{ prior }` for state-changing ops (fill, layout, variable,
  style, constraints, effects).
- Error envelope: operations throw `Error` with a `code` and optional
  `suggestion`; the plugin wraps them into the `result.error` frame.

### Undo (`packages/server/src/state/stack.ts` + `bridge/router.ts`)

`CommandStack` is an in-memory, per-session FIFO (cap 50). Every executed write
or `batch_run` pushes an `UndoEntry { id, tool, params, result }`.

`Router.undo(count)` pops entries and runs `reverse(entry)`, which uses three
strategies, in order:

1. **Created/cloned ids** (`createdIds`/`cloneId`/`cloneIds`) → issue
   `delete_node` for each. This reverses creates, duplicates, component
   instances, and whole batches.
2. **`prior` snapshot** for `apply_fill`, `set_auto_layout`, `set_variable`,
   `apply_style`, `set_constraints`, `set_effect` → re-invoke the same tool with
   the captured `prior` params (restoring the previous fill/layout/binding…).
3. **`delete_node` itself** → `UNDO_UNSUPPORTED` with a warning; deletion is not
   restorable without full node serialization.

Undo failures produce warnings; `undo` returns `{ undone, warnings }`.

## 5. Read side & DesignContext

### Normalization (`packages/plugin/src/figma/read.ts`)

The plugin reads Figma nodes through `fromFigma(node)` — a structural adapter
that picks `absoluteBoundingBox`, `fills`, `strokes`, `effects`, text props,
`layoutMode`/padding/alignment, and bound variables (`node.boundVariables.fills`)
into a minimal `DesignSourceNode`. The **pure** `normalizeNode(source, maxDepth)`
then builds the `DesignContext` tree, capping depth at `maxDepth` and flagging
`truncated` when children were cut (edge case: 10,000+ node files). Because
`normalizeNode` takes a plain object, it is unit-testable without the Figma
global — `test/read.test.ts` exercises it directly.

`DesignContext` (defined in `packages/contracts/src/design-context.ts`) is the
framework-agnostic unit produced by read tools and consumed by codegen:

```
{ id, name, type, bounds, fills, strokes, effects,
  text: { characters, fontFamily, fontSize, fontWeight, lineHeight,
          alignHorizontal, alignVertical } | null,
  layout: AutoLayout | null,
  variableBindings: Record<string,string>, children: DesignContext[] }
```

### Read tools

`readSelection` / `readNodeById` / `readMetadata` / `readScreenshot` /
`getPageChildren` (plugin) and `getVariables` / `getStyles` / `getComponents`
(plugin `variables.ts`) map 1:1 to the server read tools registered in
`tools/read.ts`. `getScreenshot` uses `node.exportAsync` (PNG/JPG/SVG) and
returns base64. `getComponents` returns component **keys** — the input to
`create_component_instance`.

## 6. Design-to-code pipeline

```
DesignContext ──designToEl(ctx)──▶ El tree (tag/text/style/children)   codegen/mappers.ts
                                     ├─ paintToCss   (fill → background/backgroundImage)
                                     ├─ layoutToCss  (AutoLayout → flexbox: direction, gap, padding, justify/align)
                                     └─ textToCss    (font-family/size/weight/line-height/align)
variables ──mapVariables(bindings, variables)──▶ { cssVars: ":root { --token: … }", varRefs }
                                        varRefs override matching style props with var(--token)
                                              ▼
                      ┌──────────────────────┬──────────────────────┐
              to_react (JSX+Tailwind)   to_vue (SFC)          to_html (page)
```

- **`mappers.ts`** — the shared `El` intermediate + flexbox mapping (FR-304)
  and Figma-variable → CSS custom-property mapping (FR-305). `mapVariables`
  returns `:root { --token: value }` plus a `prop → var(--token)` map; codegen
  tools apply the `var()` references onto existing style props.
- **`react.ts`** — maps common flexbox/text props to Tailwind classes
  (`flex-col`, `gap-[12px]`, `p-[…]`, `bg-[…]`), leaving the rest as inline
  style; `includeStyles:false` emits plain JSX.
- **`vue.ts`** — `<script setup>` SFC with inline camelCase `:style` bindings.
- **`html.ts`** — semantic HTML page with inline CSS and HTML escaping.

## 7. Security & privacy (FR-501/502/503, US3)

- **Loopback only** — `BridgeHost` listens on `127.0.0.1`; there is no token, no
  cloud, no external call path.
- **Offline guard** (`packages/server/src/state/log.ts`) — `installOfflineGuard`
  monkey-patches the global `fetch` at server startup to reject any non-loopback
  hostname with `[offline] outbound HTTP blocked (FR-502)`. `OpLog` records every
  dispatch so quickstart Scenario 4 can assert only local calls happened.
- **Consent gate** — every write path requires `confirm: true`.
- Errors carry `{ code, message, suggestion }` so an agent gets an actionable
  fix instead of a stack trace (FR-405).

## 8. Error handling

- **MCP layer** (`tools/helpers.ts`) — `handle()` wraps the tool fn; any thrown
  error becomes `{ ok:false, error:{ code:"TOOL_ERROR", message } }`, serialized
  as JSON text; `isError` is set when `!ok`.
- **Bridge layer** — plugin errors travel as `result.error` and are converted
  into rejected dispatch promises carrying `code`/`suggestion`; `NO_PLUGIN`
  (no peer registered) and per-request timeouts are surfaced with suggestions.
- **Result contract** — every tool resolves to
  `{ ok:true, data } | { ok:false, error:{ code, message, suggestion? } }`.
