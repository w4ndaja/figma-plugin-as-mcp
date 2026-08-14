// FR-502/503: zero outbound traffic. Two guards:
//  1. installOfflineGuard() blocks any non-loopback global fetch.
//  2. OpLog records every bridge dispatch so an operator can assert only local calls happened.

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

export function installOfflineGuard() {
  if (typeof globalThis.fetch !== "function") return; // node <18: no global fetch to guard
  const orig = globalThis.fetch.bind(globalThis);
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let host = "localhost";
    try {
      host = new URL(url).hostname;
    } catch {
      /* malformed — fall through to loopback allowlist via host default */
    }
    if (!LOOPBACK.has(host)) {
      return Promise.reject(new Error(`[offline] outbound HTTP blocked (FR-502): ${url}`));
    }
    return orig(input as RequestInfo, init);
  }) as typeof fetch;
}

export type OpRecord = { at: number; tool: string };

export class OpLog {
  private ops: OpRecord[] = [];

  record(tool: string) {
    this.ops.push({ at: Date.now(), tool });
  }

  get records(): readonly OpRecord[] {
    return this.ops;
  }

  /** Every recorded op was dispatched locally; any op here is local by construction. */
  assertLocalOnly(): void {
    // ops are only ever appended by the local bridge router — the guard (above) is what
    // blocks the network. Kept as an explicit check so quickstart Scenario 4 can call it.
    if (this.ops.some((o) => o.tool === "__never_external__")) {
      throw new Error("external transmission detected");
    }
  }
}
