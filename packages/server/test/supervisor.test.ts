import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import {
  ensureBridge,
  isAlive,
  readPidFile,
  type BridgePidEntry,
} from "@figma-free-mcp/contracts";

// Real-bridge lifecycle test (FR-620 bridge split): ensureBridge spawns ONE
// detached main bridge per pid file, reuses it on later calls, and respawns
// after it dies. Runs on a scratch port + temp pid file so the user's real
// ~/.figma-bridge-mcp/pid is never touched.
const scratch = mkdtempSync(join(tmpdir(), "figma-bridge-supervisor-"));
const randomPort = () => 39000 + Math.floor(Math.random() * 500);
const pidFile = join(scratch, "pid");
// The supervisor now lives in @figma-free-mcp/contracts (shared), so the test
// must point it at the server entry explicitly instead of relying on the
// bundled defaultBridgeEntry (dist/worker.js layout).
const serverEntry = fileURLToPath(new URL("../src/index.ts", import.meta.url));

afterEach(async () => {
  const entry = readPidFile(pidFile);
  if (entry && isAlive(entry.pid)) {
    try {
      process.kill(entry.pid);
    } catch {
      // already gone
    }
  }
  rmSync(scratch, { recursive: true, force: true });
});

describe("bridge supervisor ensureBridge (FR-620)", () => {
  it("spawns the main bridge, writes the pid file, and reports health", async () => {
    const port = randomPort();
    const first = await ensureBridge({
      pidFile,
      port,
      bridgeEntry: serverEntry,
      timeoutMs: 8_000,
      // The bridge now owns the harness memory store: keep it off the real
      // repo DB during tests (single-owner HelixDB lives in a scratch dir).
      env: { HARNESS_DATA_DIR: join(scratch, "data") },
    });

    expect(first.reused).toBe(false);
    expect(first.baseUrl).toBe(`http://127.0.0.1:${port}`);

    const res = await fetch(`${first.baseUrl}/health`);
    expect(res.status).toBe(200);
    const health = (await res.json()) as { ok?: boolean };
    expect(health.ok).toBe(true);

    const entry = readPidFile(pidFile) as BridgePidEntry;
    expect(entry.pid).toBeGreaterThan(0);
    expect(entry.port).toBe(port);
    expect(isAlive(entry.pid)).toBe(true);
  });

  it("reuses the running bridge instead of spawning a second listener", async () => {
    const port = randomPort();
    const first = await ensureBridge({ pidFile, port, bridgeEntry: serverEntry, timeoutMs: 8_000 });
    const entry = readPidFile(pidFile) as BridgePidEntry;

    const second = await ensureBridge({ pidFile, port, bridgeEntry: serverEntry, timeoutMs: 5_000 });
    expect(second.reused).toBe(true);
    expect(second.baseUrl).toBe(first.baseUrl);

    // The same process still owns the file — no duplicate listener.
    const after = readPidFile(pidFile) as BridgePidEntry;
    expect(after.pid).toBe(entry.pid);
  });

  it("respawns the bridge after the previous process died (stale pid file)", async () => {
    const port = randomPort();
    const first = await ensureBridge({ pidFile, port, bridgeEntry: serverEntry, timeoutMs: 8_000 });
    const firstPid = (readPidFile(pidFile) as BridgePidEntry).pid;

    process.kill(firstPid); // hard kill on Windows: pid file stays stale
    await new Promise((r) => setTimeout(r, 500));
    expect(isAlive(firstPid)).toBe(false);

    const second = await ensureBridge({ pidFile, port, bridgeEntry: serverEntry, timeoutMs: 8_000 });
    expect(second.reused).toBe(false);

    const secondPid = (readPidFile(pidFile) as BridgePidEntry).pid;
    expect(secondPid).not.toBe(firstPid);
    expect(isAlive(secondPid)).toBe(true);

    const res = await fetch(`${second.baseUrl}/health`);
    expect(res.status).toBe(200);
  });
});
