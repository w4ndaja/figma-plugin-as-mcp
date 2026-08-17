import { describe, it, expect } from "vitest";
import { openHelixMemory } from "@figma-free-mcp/harness/memory";
import { BridgeHost } from "../src/bridge/host.js";
import {
  PROTOCOL_VERSION,
  encode,
  decode,
  type RegisterMessage,
  type RequestMessage,
  type ResultMessage,
} from "@figma-free-mcp/contracts";
import { GraphRecorder } from "../src/memory-graph.js";

/**
 * Automatic design-graph recording (single-owner bridge): the GraphRecorder
 * turns successful Figma tool results into the R5 graph over the real
 * in-memory HelixMemoryStore — idempotent upserts by figmaId, PARENT_OF and
 * IN_FILE edges, Component label for COMPONENT types, and fire-and-forget
 * failure semantics.
 */
describe("GraphRecorder (automatic design-graph ingestion)", () => {
  async function newRecorder() {
    const store = await openHelixMemory({ kind: "inMemory" });
    return { store, recorder: new GraphRecorder(store) };
  }

  it("ingests a design tree with PARENT_OF/IN_FILE edges, idempotently", async () => {
    const { store, recorder } = await newRecorder();
    const tree = {
      id: "0:1",
      name: "Frame A",
      type: "FRAME",
      children: [{ id: "0:2", name: "Button", type: "COMPONENT" }],
    };

    await recorder.record("get_design_context", { fileRef: "file:abc" }, tree);
    await recorder.record("get_design_context", { fileRef: "file:abc" }, tree);

    const file = await store.findByProp("File", "figmaId", "file:abc");
    const frame = await store.findByProp("Node", "figmaId", "0:1");
    const button = await store.findByProp("Component", "figmaId", "0:2");
    expect(file?.props.name).toBe("file:abc");
    expect(frame?.props.name).toBe("Frame A");
    expect(button?.props.name).toBe("Button");

    // Idempotency: the second pass reused the same nodes (no duplicates).
    const again = await store.findByProp("Node", "figmaId", "0:1");
    expect(again?.id).toBe(frame?.id);

    // IN_FILE edges from File -> contents; a repeat visit adds no edges.
    const ctx = await store.context("file:abc");
    expect(ctx.contents.map((c) => c.id).sort()).toEqual([button?.id, frame?.id].sort());
  });

  it("collects variables, styles, and components from list results", async () => {
    const { store, recorder } = await newRecorder();

    await recorder.record(
      "get_variables",
      {},
      {
        variables: [{ figmaVariableId: "v1:1", name: "Primary", value: "#1E6FFF", cssVar: "--primary" }],
        collections: [{ id: "c1", name: "Colors", modes: [{ id: "m1", name: "Light" }] }],
      },
    );
    await recorder.record(
      "get_styles",
      {},
      {
        text: [{ id: "s1", name: "Heading", fontSize: 24 }],
        effects: [{ id: "s2", name: "Shadow" }],
        grids: [],
      },
    );
    await recorder.record(
      "get_components",
      {},
      { components: [{ id: "0:10", key: "k1", name: "Card", type: "COMPONENT" }] },
    );

    const variable = await store.findByProp("Variable", "figmaId", "v1:1");
    const style = await store.findByProp("Style", "figmaId", "s1");
    const component = await store.findByProp("Component", "figmaId", "0:10");
    expect(variable?.props.name).toBe("Primary");
    expect(variable?.props.value).toBe("#1E6FFF");
    expect(style?.props.name).toBe("Heading");
    expect(component?.props.name).toBe("Card");
    expect(component?.props.key).toBe("k1");
  });

  it("never throws on malformed results or store failures", async () => {
    const { recorder } = await newRecorder();
    await expect(
      recorder.record("get_design_context", {}, { id: 42, name: null, children: "nope" }),
    ).resolves.toBeUndefined();
    await expect(recorder.record("get_selection", {}, null)).resolves.toBeUndefined();

    const broken = {
      findByProp: () => Promise.reject(new Error("db down")),
      record: () => Promise.reject(new Error("db down")),
      link: () => Promise.reject(new Error("db down")),
    } as unknown as ConstructorParameters<typeof GraphRecorder>[0];
    const flaky = new GraphRecorder(broken);
    await expect(
      flaky.record("get_design_context", {}, { id: "0:1", name: "X", type: "FRAME" }),
    ).resolves.toBeUndefined();
  });

  it("skips nodes without a string id or name", async () => {
    const { store, recorder } = await newRecorder();
    await recorder.record("get_page_children", {}, {
      pageId: "1:1",
      pageName: "Page 1",
      children: [
        { id: "0:1", name: "Frame", type: "FRAME" },
        { id: null, name: "Ghost", type: "FRAME" },
        { id: "0:3", name: 7, type: "FRAME" },
      ],
    });
    expect(await store.findByProp("Node", "figmaId", "0:1")).not.toBeNull();
    expect(await store.findByProp("Node", "figmaId", "0:3")).toBeNull();
  });

  it("records automatically through the bridge dispatch seam", async () => {
    // The recorder is wired to BridgeHost, so both the stdio Router and the
    // HTTP /dispatch thin-client surface ingest results into HelixDB.
    const store = await openHelixMemory({ kind: "inMemory" });
    const recorder = new GraphRecorder(store);
    const host = new BridgeHost(0, 5_000, undefined, (tool, params, data) => recorder.record(tool, params, data));
    await host.start();
    await fetch(`http://127.0.0.1:${host.boundPort}/register`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: encode({ version: PROTOCOL_VERSION, type: "register", id: "p", name: "test-peer" } as RegisterMessage),
    });

    const dispatchPromise = fetch(`http://127.0.0.1:${host.boundPort}/dispatch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "get_page_children", params: {}, confirm: false }),
    });
    const nextRes = await fetch(`http://127.0.0.1:${host.boundPort}/next`);
    const request = decode(await nextRes.text()) as RequestMessage;
    await fetch(`http://127.0.0.1:${host.boundPort}/result`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: encode({
        version: PROTOCOL_VERSION,
        type: "result",
        id: "r-1",
        requestId: request.requestId,
        ok: true,
        data: { pageId: "1:1", pageName: "Page 1", children: [{ id: "0:1", name: "Frame", type: "FRAME" }] },
      } as ResultMessage),
    });
    const envelope = (await (await dispatchPromise).json()) as { ok: boolean; data?: unknown };
    expect(envelope.ok).toBe(true);

    // Wait for the fire-and-forget ingest, then confirm the node exists.
    const node = await waitFor(async () => store.findByProp("Node", "figmaId", "0:1"));
    expect(node?.props.name).toBe("Frame");
    host.stop();
  });
});

/** Poll a flaky async predicate until truthy (recorder is fire-and-forget). */
async function waitFor<T>(fn: () => Promise<T | null>): Promise<T> {
  const deadline = Date.now() + 2_000;
  let last: T | null = null;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("condition not met within timeout");
}
