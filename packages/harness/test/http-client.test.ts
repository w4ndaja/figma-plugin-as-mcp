import { describe, it, expect, afterEach } from "vitest";
import { BridgeHost } from "../../server/src/bridge/host.js";
import { createMemoryHttp } from "../../server/src/memory-http.js";
import { openHelixMemory } from "../src/memory/index.js";
import { TestEmbedder } from "../src/memory/embed.js";
import { HttpBridge, HttpMemoryStore } from "../src/memory/http-client.js";

/**
 * T016: harness thin-client over the single-owner bridge. The client never
 * opens HelixDB — every op is forwarded over HTTP to a live BridgeHost that
 * owns an in-memory store. Same embedder on both sides keeps vectors aligned.
 */
describe("HttpMemoryStore thin client (single-owner bridge)", () => {
  const embedder = new TestEmbedder();
  let host: BridgeHost;
  let store: HttpMemoryStore;

  afterEach(async () => {
    host?.stop();
  });

  async function start(): Promise<void> {
    const owner = await openHelixMemory({ kind: "inMemory", embedder });
    host = new BridgeHost(0, 5_000, createMemoryHttp(owner));
    await host.start();
    store = new HttpMemoryStore(`http://127.0.0.1:${host.boundPort}`, embedder);
  }

  it("records, recalls, and counts through the bridge without opening the DB", async () => {
    await start();
    const brief = "apply design tokens to a button component";
    const { id } = await store.record("Task", { brief }, [
      { property: "brief", vector: await embedder.embed(brief) },
    ]);
    expect(id).toBeDefined();

    const hits = await store.recall(brief, { k: 3 });
    expect(hits[0]?.label).toBe("Task");
    expect(hits[0]?.props.brief).toBe(brief);

    const counts = await store.countNodesByLabel();
    expect(counts.total).toBe(1);
    expect(counts.byLabel.Task).toBe(1);
  });

  it("seeds skills with client-computed vectors", async () => {
    await start();
    const markdown = "## Foundations\nseed foundations\n\n## Components\nseed button\n";
    const vectors = await Promise.all(
      ["## Foundations\nseed foundations", "## Components\nseed button"].map((t) =>
        embedder.embed(t),
      ),
    );
    const count = await store.seedSkills(markdown, { vectors });
    expect(count).toBe(2);
    const ctx = await store.context();
    const counts = await store.countNodesByLabel();
    expect(counts.byLabel.Skill).toBe(2);
    expect(ctx.tasks.length).toBe(0);
  });

  it("close() is a no-op: the bridge still serves after the client 'closes'", async () => {
    await start();
    await store.record("Task", { brief: "survive close" }, [
      { property: "brief", vector: await embedder.embed("survive close") },
    ]);
    await store.close(); // must NOT drop the shared DB connection
    const counts = await store.countNodesByLabel();
    expect(counts.byLabel.Task).toBe(1);
  });

  it("HttpBridge pings /health and reports plugin connectivity", async () => {
    await start();
    const bridge = new HttpBridge(`http://127.0.0.1:${host.boundPort}`);
    const ping = await bridge.ping();
    expect(ping.connected).toBe(false); // no plugin attached in tests
    expect(typeof ping.latencyMs).toBe("number");
    expect(ping.message).toBeTruthy();
  });

  it("surfaces bridge errors as thrown messages", async () => {
    await start();
    await expect(store.recall("", { k: 1 })).rejects.toThrow(/query/);
  });
});
