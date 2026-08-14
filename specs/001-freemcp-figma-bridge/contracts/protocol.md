# Contract: HTTP Long-Poll Bridge Protocol

Transport between the Figma plugin and the local MCP server (FR-402). The
plugin makes **outbound** HTTP requests to the server's `http://127.0.0.1:3700`
host (plugins cannot accept inbound TCP, and the plugin sandbox has no
`WebSocket` global — only `fetch`; see [research.md](../research.md) R2).
Frames are JSON text. Message keys are stable — change requires a
`protocolVersion` bump. CORS is open (`Access-Control-Allow-Origin: *`) and
request bodies use `text/plain` to keep POSTs preflight-free.

**Protocol version**: `1`

## Endpoints

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/register` | handshake — plugin sends `{ type: "register", name }`; server replies `{ type: "registered", peerId, protocolVersion }` |
| `GET` | `/next` | plugin polls for the next request; server answers immediately if one is queued, else holds up to 20s (204 on idle timeout) |
| `POST` | `/result` | plugin delivers a completed command (`{ type: "result", requestId, ok, data \| error }`) |

## Connection lifecycle

```text
plugin ──POST /register──▶ server  →  server replies { type: "registered", peerId, protocolVersion }
plugin ──GET /next───────▶ server  →  server answers { type: "request", requestId, command, confirm }
                                           (or 204 after 20s idle; plugin re-polls)
plugin ──POST /result────▶ server  (completed command, carries tool result/error)
plugin ──disconnect──────▶ server  →  stack + peer state cleared (edge case: mid-op loss)
                                     (plugin re-registers on reconnect)
```

## Message envelope

Every frame is `{ version: 1, id: string, type: T, ... }`.

### plugin → server

| type | payload | notes |
|------|---------|-------|
| `register` | `{ name, capabilities }` | handshake; may include `{ tools: string[] }` |
| `result` | `{ requestId, ok, data \| error: {code,message,suggestion} }` | response to a request |

### server → plugin

| type | payload | notes |
|------|---------|-------|
| `registered` | `{ peerId, protocolVersion }` | body of the `/register` response |
| `request` | `{ requestId, command: { tool, params }, confirm: boolean }` | a routed tool invocation, delivered by `/next` |
| `error` | `{ requestId, message }` | bridge-level error (bad frame, unknown tool) |

## Command routing (FR-402)

1. Server receives MCP tool call → assigns `requestId` → queues a `request`
   frame for the registered peer; the peer's pending `GET /next` is answered
   with it.
2. For write tools, server sets `confirm: true` (consent granted by the agent
   at the MCP layer, FR-504) — the plugin does **not** re-prompt for a
   single-batch grant.
3. Plugin executes against the Figma API, `POST /result` back.
4. Server resolves the originating MCP call with `{ ok, data }` / error
   (FR-405).

## Batching (FR-208)

`batch_run` arrives as one `request` whose `params.ops` is an array of write
ops. The plugin executes them serially in one animation frame cycle and returns
a single aggregated `result` (per-op success/failure), so 100+ ops complete
without UI blocking.

## Concurrency (edge case)

Requests are assigned sequential requestIds; a peer is marked `busy` during a
batch, and queued requests wait — single-user tool, no parallelism (FR-403
context).

## Reconnect & double-poll (edge case)

A `/next` poll times out at 20s (204) and the plugin immediately re-polls. If a
plugin re-registers while an old poll is still held, the server discards the
stale waiter so it never replies to one request twice ("Cannot write headers
after they are sent").

## Latency (SC-010)

Local loopback long-poll adds < 100ms round-trip in practice; the `ping` MCP
tool reports measured latency for observability.