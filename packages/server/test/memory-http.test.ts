import { describe, it, expect, afterEach } from "vitest";
import { BridgeHost } from "../src/bridge/host.js";
import { createMemoryHttp } from "../src/memory-http.js";
import { openHelixMemory } from "@figma-free-mcp/harness/memory";
import { TestEmbedder } from "@figma-free-mcp/harness/memory/embed";

/**
 * Single-owner memory on the bridge (T016): the live BridgeHost mounts the
 * /memory/* surface over a real in-memory HelixMemoryStore, and the test
 * drives it over real HTTP — the exact transport thin clients use. The
 * embedder parses to TestEmbedder vectors so recall/seed stay deterministic.
 */
describe("bridge memory surface (single-owner HelixDB)", () => {
  const embedder = new TestEmbedder();
  let host: BridgeHost;
  let baseUrl: string;

  afterEach(async () => {
    host?.stop();
  });

  async function startHost(): Promise<void> {
    const store = await openHelixMemory({ kind: "inMemory", embedder });
    host = new BridgeHost(0, 5_000, createMemoryHttp(store));
    await host.start();
    baseUrl = `http://127.0.0.1:${host.boundPort}`;
  }

  async function post(path: string, body: unknown): Promise<{ status: number; body: unknown }> {
    const res = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  it("records and recalls with a client-supplied vector", async () => {
    await startHost();
    const brief = "apply design tokens to a button component";
    const vec = await embedder.embed(brief);
    const rec = await post("/memory/record", {
      kind: "Task",
      props: { brief },
      embeddings: [{ property: "brief", vector: vec }],
    });
    const recBody = rec.body as { ok: boolean; data?: { id: string } };
    expect(recBody.ok).toBe(true);
    expect(recBody.data?.id).toBeTruthy();

    const hit = await post("/memory/recall", {
      query: brief,
      k: 3,
      vector: vec,
    });
    const hitBody = hit.body as {
      ok: boolean;
      data?: { hits: { id: string; label: string; props: Record<string, unknown> }[] };
    };
    expect(hitBody.ok).toBe(true);
    expect(hitBody.data?.hits[0]?.label).toBe("Task");
    expect(hitBody.data?.hits[0]?.props.brief).toBe(brief);
  });

  it("links a File to its contents and returns the working set", async () => {
    await startHost();
    const file = await post("/memory/record", { kind: "File", props: { ref: "file:123" } });
    const comp = await post("/memory/record", { kind: "Component", props: { name: "Button" } });
    const fileId = (file.body as { data: { id: string } }).data.id;
    const compId = (comp.body as { data: { id: string } }).data.id;

    const link = await post("/memory/link", {
      // IN_FILE points from the component to its containing File (the
      // store's context() reads contents via n(file).in("IN_FILE")).
      from: compId,
      to: fileId,
      label: "IN_FILE",
      props: { note: "linked" },
    });
    expect((link.body as { ok: boolean }).ok).toBe(true);

    const ctx = await post("/memory/context", { fileRef: "file:123" });
    const ctxBody = ctx.body as {
      data: { file?: { id: string }; contents: { id: string; label: string }[] };
    };
    expect(ctxBody.data.file?.id).toBe(fileId);
    expect(ctxBody.data.contents.map((c) => c.id)).toContain(compId);
  });

  it("seeds Skill sections idempotently and reports per-label counts", async () => {
    await startHost();
    const markdown = "## Tokens & theming\nseed tokens\n\n## Components\nseed button\n";
    const vectors = await Promise.all(
      ["## Tokens & theming\nseed tokens", "## Components\nseed button"].map((t) =>
        embedder.embed(t),
      ),
    );
    const seed = await post("/memory/seed", { markdown, vectors });
    expect((seed.body as { data: { count: number } }).data.count).toBe(2);

    const counts = await post("/memory/counts", {});
    const countsBody = counts.body as { data: { byLabel: Record<string, number>; total: number } };
    expect(countsBody.data.byLabel.Skill).toBe(2);
    expect(countsBody.data.total).toBe(2);
  });

  it("wraps errors in the ok:false envelope and 404s unknown paths", async () => {
    await startHost();
    const bad = await post("/memory/recall", { query: "" });
    const badBody = bad.body as { ok: boolean; error?: { code: string } };
    expect(badBody.ok).toBe(false);
    expect(badBody.error?.code).toBe("BAD_REQUEST");

    const missing = await fetch(`${baseUrl}/memory/nope`, { method: "POST", body: "{}" });
    expect(missing.status).toBe(404);
  });
});
