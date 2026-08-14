import { describe, it, expect } from "vitest";
import { BridgeHost } from "../src/bridge/host";
import { PROTOCOL_VERSION, encode, decode, type RegisterMessage, type ResultMessage, type RequestMessage } from "@figma-free-mcp/contracts";

const baseUrl = (host: BridgeHost) => `http://127.0.0.1:${host.boundPort}`;

async function reg(host: BridgeHost, id: string) {
  await fetch(`${baseUrl(host)}/register`, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: encode({ version: PROTOCOL_VERSION, type: "register", id, name: id } as RegisterMessage),
  });
}

// Starts a /next long-poll and captures whatever the server sends (or null on 204).
function poll(host: BridgeHost): Promise<RequestMessage | null> {
  return fetch(`${baseUrl(host)}/next`).then(async (r) =>
    r.status === 204 ? null : decode(await r.text()) as RequestMessage,
  );
}

async function answer(host: BridgeHost, request: RequestMessage) {
  const result: ResultMessage = {
    version: PROTOCOL_VERSION,
    type: "result",
    id: "r-" + request.requestId,
    requestId: request.requestId,
    ok: true,
    data: { delivered: request.peerId },
  };
  await fetch(`${baseUrl(host)}/result`, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: encode(result),
  });
}

describe("BridgeHost waiter lifecycle (double-write regression)", () => {
  it("delivers to the new peer, 204s the stale waiter, and never double-writes", async () => {
    const host = new BridgeHost(0);
    await host.start();
    try {
      await reg(host, "real-plugin");
      const stale = poll(host); // waiter from the old peer
      await reg(host, "probe"); // re-register must void stale waiters
      const current = poll(host); // waiter from the live peer

      const dispatchPromise = host.dispatch("req-x", "get_selection", {}, false);
      const request = await current; // the request goes to the live waiter
      expect(request).toMatchObject({ requestId: "req-x", peerId: "probe" });

      await answer(host, request!);
      await expect(dispatchPromise).resolves.toMatchObject({ delivered: "probe" });

      expect(await stale).toBeNull(); // stale waiter got a clean 204, not a re-dispatch
    } finally {
      host.stop();
    }
  });
});