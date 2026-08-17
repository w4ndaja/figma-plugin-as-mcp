/**
 * Task 12 (FR-604/605, SC-022): worker-side `figma-memory` MCP — capped tools.
 *
 * The worker sub-agent gets exactly three memory tools and no conversation
 * history (FR-602/605):
 *
 *   - `memory.context`  — the bounded working set (reuses
 *     `assembleWorkingSet`, hard cap WORKING_SET_MAX_CHARS ≈ 8k chars). The
 *     worker's entire Figma context comes from this, never from history.
 *   - `memory.record`   — persist one Figma tool result. Hard cap: inputs
 *     longer than RECORD_MAX_CHARS (4k chars) are rejected with TOO_LARGE
 *     before anything reaches HelixDB. Writes a Task or Decision node (with
 *     an embedding via the configured Embedder) and returns a one-line
 *     `#task:<id>` / `#decision:<id>` handle — the compact-context invariant
 *     (FR-605): only one-line handles are echoed into worker context.
 *   - `memory.recall`   — MemoryStore.recall, returned as compact hits with
 *     provenance (label + id + similarity + clipped text).
 *
 * Storage flows exclusively through the MemoryStore interface (memory/store.ts)
 * so the backend stays swappable; `createMemoryMcpServer` wires the handlers
 * into an @modelcontextprotocol/sdk McpServer for worker processes only
 * (FR-620 — never the main session).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { TestEmbedder, type Embedder } from "./memory/embed.js";
import type { MemoryStore } from "./memory/store.js";
import { assembleWorkingSet, WORKING_SET_MAX_CHARS } from "./worker/context.js";
import { clip } from "./worker/summarize.js";

/** Hard cap on `memory.record` resultJson input (chars) — FR-605/SC-022. */
export const RECORD_MAX_CHARS = 4000;
/** Clip length for a `memory.recall` hit excerpt (chars). */
export const RECALL_HIT_TEXT_MAX_CHARS = 400;

/** Stable error codes returned by the capped memory tools. */
export const ERROR_CODES = {
  /** Input exceeds RECORD_MAX_CHARS (spec-pinned, FR-605). */
  TOO_LARGE: "TOO_LARGE",
  /** Malformed input: not JSON, wrong type, unknown kind. */
  BAD_REQUEST: "BAD_REQUEST",
  /** Unexpected storage failure. */
  TOOL_ERROR: "TOOL_ERROR",
} as const;

/** Tool-result contract shared by all three memory tools. */
export type MemoryToolResult =
  | { ok: true; data: unknown }
  | { ok: false; error: { code: string; message: string; suggestion?: string } };

export interface MemoryMcpOptions {
  /** HelixDB-backed MemoryStore the tools read/write around (FR-614). */
  store: MemoryStore;
  /** Embedder for persisted Task/Decision vectors. Defaults to TestEmbedder. */
  embedder?: Embedder;
}

/** memory.context arguments (all optional; worker/context.ts caps apply). */
export interface ContextToolArgs {
  /** Task brief; used as the recall query for skills (FR-613). */
  brief?: string;
  /** Optional Figma file reference to scope the file snapshot. */
  fileRef?: string;
  /** Tail of recent commands to include in the working set. */
  commandTail?: string[];
  /** One-line node handles the worker may reference. */
  nodeHandles?: string[];
}

/** memory.record arguments: the result JSON to persist (hard-capped). */
export interface RecordToolArgs {
  /** JSON string with `kind: "task" | "decision"` plus result props. */
  resultJson: string;
}

/** memory.recall arguments. */
export interface RecallToolArgs {
  /** Natural-language question to recall against (FR-623). */
  question: string;
  /** Top-k hits to return. Defaults to 5, clamped 1..20. */
  k?: number;
}

function badRequest(message: string): MemoryToolResult {
  return { ok: false, error: { code: ERROR_CODES.BAD_REQUEST, message } };
}

/**
 * memory.context — bounded working set (reuses assembleWorkingSet; the ~8k
 * char cap is enforced inside worker/context.ts and asserted here).
 */
export async function contextTool(
  store: MemoryStore,
  args: ContextToolArgs = {},
): Promise<MemoryToolResult> {
  const ws = await assembleWorkingSet({
    store,
    brief: args.brief ?? "",
    fileRef: args.fileRef,
    commandTail: args.commandTail,
    nodeHandles: args.nodeHandles,
  });
  return {
    ok: true,
    data: {
      text: ws.text,
      chars: ws.chars,
      fileSnapshot: ws.fileSnapshot,
      skillExcerpts: ws.skillExcerpts,
      decisions: ws.decisions,
      commandTail: ws.commandTail,
      nodeHandles: ws.nodeHandles,
    },
  };
}

/**
 * memory.record — hard cap first (TOO_LARGE before parse/parse errors), then
 * persist a Task/Decision node with an embedding and return a one-line handle.
 */
export async function recordTool(
  store: MemoryStore,
  args: RecordToolArgs,
  embedder: Embedder = new TestEmbedder(),
): Promise<MemoryToolResult> {
  const resultJson = args?.resultJson;
  if (typeof resultJson !== "string") {
    return badRequest("resultJson must be a JSON string");
  }
  if (resultJson.length > RECORD_MAX_CHARS) {
    return {
      ok: false,
      error: {
        code: ERROR_CODES.TOO_LARGE,
        message: `resultJson exceeds ${RECORD_MAX_CHARS} chars (got ${resultJson.length}); keep results compact (FR-605)`,
        suggestion: "trim the result and retry",
      },
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(resultJson);
  } catch {
    return badRequest("resultJson is not valid JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return badRequest("resultJson must decode to a JSON object");
  }

  const raw = parsed as Record<string, unknown>;
  const kindRaw = raw.kind;
  const isTask = kindRaw === "task";
  const isDecision = kindRaw === "decision";
  if (kindRaw !== undefined && !isTask && !isDecision) {
    return badRequest(`kind must be "task" or "decision" (got ${JSON.stringify(kindRaw)})`);
  }
  const label: "Task" | "Decision" = isTask ? "Task" : "Decision";

  const props: Record<string, unknown> = { ...raw };
  delete props.kind;

  // Embed the node's searchable text property (Task.brief / Decision.text).
  const textProperty = isTask ? "brief" : "text";
  const text = String(props[textProperty] ?? "");
  const embeddings = [{ property: textProperty, vector: await embedder.embed(text) }];
  const { id } = await store.record(label, props, embeddings);

  // One-line handle is all that is ever echoed into worker context (FR-605).
  return { ok: true, data: { handle: `#${label.toLowerCase()}:${id}`, id } };
}

/** memory.recall — MemoryStore.recall → compact hits with provenance. */
export async function recallTool(
  store: MemoryStore,
  args: RecallToolArgs,
): Promise<MemoryToolResult> {
  const question = args?.question;
  if (typeof question !== "string" || question.length === 0) {
    return badRequest("question must be a non-empty string");
  }
  const requested = typeof args?.k === "number" ? Math.floor(args.k) : 5;
  const k = Math.min(20, Math.max(1, requested));

  const hits = await store.recall(question, { k });
  return {
    ok: true,
    data: hits.map((h) => ({
      id: h.id,
      label: h.label,
      score: h.score,
      text: clip(String(h.props.text ?? h.props.name ?? ""), RECALL_HIT_TEXT_MAX_CHARS),
    })),
  };
}

/**
 * Register the three capped memory tools onto an existing McpServer. The
 * consolidated `figma-mcp` entry registers them alongside the figma tools and
 * the harness tools on one server; `createMemoryMcpServer` is the standalone
 * (legacy) wrapper for a dedicated `figma-memory` server.
 */
export function registerMemoryTools(server: McpServer, options: MemoryMcpOptions): void {
  const { store } = options;
  const embedder = options.embedder ?? new TestEmbedder();

  server.registerTool(
    "memory.context",
    {
      description:
        `Bounded working set for this task (<= ${WORKING_SET_MAX_CHARS} chars): skills, ` +
        "prior decisions, file snapshot, command tail, node handles. Use it instead of " +
        "conversation history.",
      inputSchema: z.object({
        brief: z.string().optional(),
        fileRef: z.string().optional(),
        commandTail: z.array(z.string()).optional(),
        nodeHandles: z.array(z.string()).optional(),
      }),
    },
    async (args) => toContent(await contextTool(store, (args ?? {}) as ContextToolArgs)),
  );

  server.registerTool(
    "memory.record",
    {
      description:
        `Persist one Figma tool result to HelixDB. resultJson is a JSON string ` +
        `(<= ${RECORD_MAX_CHARS} chars; larger inputs are rejected with TOO_LARGE) with ` +
        'kind "task" or "decision" plus result props. Returns a one-line handle ' +
        "(#task:<id> / #decision:<id>) — the only thing echoed into your context.",
      inputSchema: z.object({ resultJson: z.string() }),
    },
    async (args) => toContent(await recordTool(store, (args ?? {}) as RecordToolArgs, embedder)),
  );

  server.registerTool(
    "memory.recall",
    {
      description:
        "Semantic recall from HelixDB memory: top-k compact hits with provenance " +
        "(label, id, similarity, clipped text).",
      inputSchema: z.object({
        question: z.string(),
        k: z.number().int().min(1).max(20).optional(),
      }),
    },
    async (args) => toContent(await recallTool(store, (args ?? {}) as RecallToolArgs)),
  );
}

/** Wire the three capped tools into a standalone `figma-memory` McpServer. */
export function createMemoryMcpServer(options: MemoryMcpOptions): McpServer {
  const server = new McpServer({ name: "figma-memory", version: "0.1.0" });
  registerMemoryTools(server, options);
  return server;
}

/** MCP content block for a MemoryToolResult (isError mirrors server/helpers.ts). */
async function toContent(result: MemoryToolResult): Promise<{
  isError: boolean;
  content: { type: "text"; text: string }[];
}> {
  return {
    isError: !result.ok,
    content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
  };
}
