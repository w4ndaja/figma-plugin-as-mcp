/**
 * Bridge supervisor — exactly-one main bridge server per user (FR-620 split).
 *
 * Shared by both sides of the split: the main bridge server
 * (`packages/server`) publishes its pid here, and every thin client — the
 * worker-facing MCP server (`dist/worker.js`) and the harness-control MCP
 * server (`figma-harness`) — runs `ensureBridge()` on startup instead of
 * opening the bridge's resources (plugin port, HelixDB memory) themselves.
 *
 * The main bridge server (`dist/index.js`) OWNS the plugin port (default
 * 3700) and is a long-lived local process the Figma desktop plugin connects
 * to. It also owns the harness memory store (HelixDB, one connection).
 * Worker/harness-facing MCP servers are thin clients: they do NOT listen on
 * the port and do NOT open the memory DB; they forward tool calls to the
 * bridge over HTTP (`POST /dispatch`, `/memory/*` — see ./host.ts).
 *
 * Ownership is tracked by a PID file at `~/.figma-bridge-mcp/pid` (JSON:
 * { pid, port, startedAt }). Any MCP server that starts runs `ensureBridge()`:
 *
 *   1. Read the PID file. If it names a process that is alive AND the bridge
 *      answers `GET /health` — reuse it (no spawn).
 *   2. If the file is missing, or the process is dead, or health fails —
 *      kill any stale holder (best effort), remove the file, spawn the bridge
 *      detached (it outlives every MCP worker), wait for health, then write
 *      the PID file so later MCP servers recognize the active bridge.
 *
 * The PID file lives under the user's home (not the repo) because the bridge
 * + Figma plugin pair is a user-level resource shared across projects.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const BRIDGE_PID_FILE = join(homedir(), ".figma-bridge-mcp", "pid");
export const BRIDGE_DEFAULT_PORT = 3700;
export const BRIDGE_TIMEOUT_MS = 10_000;

export interface BridgePidEntry {
  pid: number;
  port: number;
  startedAt: string;
}

export interface EnsureBridgeResult {
  /** Base URL of the active bridge (e.g. http://127.0.0.1:3700). */
  baseUrl: string;
  /** true when an existing bridge was reused, false when this call spawned it. */
  reused: boolean;
}

export interface EnsureBridgeOptions {
  /** PID file to consult/claim. Tests override to avoid touching ~/. */
  pidFile?: string;
  /** Path to the bridge entry (dist/index.js when built, src/index.ts in tests). */
  bridgeEntry?: string;
  /** Bridge listen port. */
  port?: number;
  /** How long to wait for the spawned bridge's /health. */
  timeoutMs?: number;
  /**
   * Extra environment for the spawned bridge (merged under the inherited
   * `process.env`). Used to hand the singleton its shared resources — e.g.
   * `HARNESS_DATA_DIR` so the bridge owns the same HelixDB location the
   * calling MCP server expects.
   */
  env?: Record<string, string | undefined>;
}

/** Resolve the bridge entry for the current layout (bundled dist vs src). */
export function defaultBridgeEntry(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  // Layouts this must resolve under:
  //   dist/worker.js (bundled, esbuild)  -> sibling dist/index.js
  //   src/bridge/supervisor.ts (vitest) -> ../../dist/index.js when built
  //   src/bridge/supervisor.ts (no build) -> ../index.ts run via tsx
  const candidates = [
    resolve(here, "./index.js"),
    resolve(here, "../../dist/index.js"),
    resolve(here, "../index.ts"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[candidates.length - 1]!;
}

export function readPidFile(pidFile: string): BridgePidEntry | null {
  try {
    const raw = JSON.parse(readFileSync(pidFile, "utf8")) as Partial<BridgePidEntry>;
    if (typeof raw.pid !== "number" || typeof raw.port !== "number") return null;
    return { pid: raw.pid, port: raw.port, startedAt: String(raw.startedAt ?? "") };
  } catch {
    return null;
  }
}

/** Windows-safe alive check: `kill(pid, 0)` throws only when the pid is gone. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function healthOk(baseUrl: string, timeoutMs: number): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 2_000));
    const res = await fetch(`${baseUrl}/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return false;
    const body = (await res.json()) as { ok?: boolean };
    return body.ok === true;
  } catch {
    return false;
  }
}

function writePidFile(pidFile: string, entry: BridgePidEntry): void {
  mkdirSync(dirname(pidFile), { recursive: true });
  writeFileSync(pidFile, JSON.stringify(entry), "utf8");
}

function clearPidFile(pidFile: string, ownedBy: number): void {
  const current = readPidFile(pidFile);
  if (current && current.pid === ownedBy) {
    try {
      rmSync(pidFile);
    } catch {
      // best effort
    }
  }
}

function spawnBridge(
  entry: string,
  port: number,
  pidFile: string,
  env: EnsureBridgeOptions["env"],
): { pid: number } {
  const isTs = entry.endsWith(".ts");
  const args = isTs
    ? ["--import", "tsx", entry] // src layout (vitest): run TS directly
    : [entry]; // dist layout: plain node
  const child = spawn(process.execPath, args, {
    cwd: dirname(entry),
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: {
      ...process.env,
      ...env,
      FREEMCP_PORT: String(port),
      FIGMA_BRIDGE_PID_FILE: pidFile,
    },
  });
  child.unref();
  return { pid: child.pid ?? process.pid };
}

/**
 * Ensure exactly one main bridge is running for this user. Called by the
 * worker-facing MCP server on startup (and by tests with overridden options).
 */
export async function ensureBridge(options: EnsureBridgeOptions = {}): Promise<EnsureBridgeResult> {
  const pidFile = options.pidFile ?? BRIDGE_PID_FILE;
  const entry = options.bridgeEntry ?? defaultBridgeEntry();
  const port = options.port ?? BRIDGE_DEFAULT_PORT;
  const timeoutMs = options.timeoutMs ?? BRIDGE_TIMEOUT_MS;
  const baseUrl = `http://127.0.0.1:${port}`;

  const existing = readPidFile(pidFile);
  if (existing && existing.port === port && isAlive(existing.pid)) {
    if (await healthOk(baseUrl, timeoutMs)) {
      return { baseUrl, reused: true };
    }
    // Process alive but bridge not answering (zombie or pid reuse): kill it.
    try {
      process.kill(existing.pid);
    } catch {
      // already gone
    }
    clearPidFile(pidFile, existing.pid);
  }

  // No usable bridge: spawn detached and wait for health.
  const spawned = spawnBridge(entry, port, pidFile, options.env);
  writePidFile(pidFile, { pid: spawned.pid, port, startedAt: new Date().toISOString() });

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await healthOk(baseUrl, timeoutMs)) {
      writePidFile(pidFile, { pid: spawned.pid, port, startedAt: new Date().toISOString() });
      return { baseUrl, reused: false };
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  clearPidFile(pidFile, spawned.pid);
  throw new Error(
    `bridge did not become healthy within ${timeoutMs}ms (pid ${spawned.pid}, ${entry}). ` +
      "Is port 3700 held by another process? Kill it and retry.",
  );
}

/** Used by the bridge entry itself (src/index.ts) to publish its pid. */
export function publishBridgePid(pid: number, port: number, pidFile = BRIDGE_PID_FILE): void {
  try {
    writePidFile(pidFile, { pid, port, startedAt: new Date().toISOString() });
  } catch (err) {
    console.error(`[bridge] could not write pid file ${pidFile}: ${(err as Error).message}`);
  }
}

/** Remove the pid file when the bridge exits, only if we still own it. */
export function unpublishBridgePid(pid: number, pidFile = BRIDGE_PID_FILE): void {
  clearPidFile(pidFile, pid);
}
