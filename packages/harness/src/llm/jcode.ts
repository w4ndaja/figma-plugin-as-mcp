/**
 * Task 9: LlmCpu impl A — headless jcode CLI spawn.
 *
 * Pinned mechanism (research.md R4, verified 2026-08-14):
 *
 *     jcode run --json <message> [--quiet]
 *
 * runs one headless jcode session with the given prompt and exits, emitting
 * machine-readable JSON on stdout:
 *
 *     { session_id, provider, model, text, usage: { input_tokens, output_tokens,
 *       cache_read_input_tokens, cache_creation_input_tokens } }
 *
 * Each task gets a fresh process whose context is discarded on exit — the
 * worker is a stateless LLM CPU over persistent disk. `--quiet` suppresses
 * non-error CLI/status output so stdout carries only the JSON result.
 *
 * The spawn command is configurable so tests can drive a scripted child in CI
 * (no real CLI, no provider); the default is the pinned invocation above.
 */
import { spawn } from "node:child_process";
import type { LlmCpu, LlmResult } from "./types.js";

export interface JcodeLlmCpuOptions {
  /**
   * Full argv of the command to spawn (default: `["jcode", "run", "--json",
   * "--quiet"]`). The prompt is appended as the final positional argument.
   * Tests override this with a scripted child, e.g.
   * `[process.execPath, "<fake>.cjs", "run", "--json"]`.
   */
  argv?: string[];
  /** Working directory for the child (default: process.cwd()). */
  cwd?: string;
  /** Kill the child and reject after this many ms (default: 10 min). */
  timeoutMs?: number;
}

/** The documented JSON shape emitted by `jcode run --json`. */
export interface JcodeRunJson {
  text?: unknown;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number | null;
  };
}

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

export class JcodeLlmCpu implements LlmCpu {
  private readonly argv: string[];
  private readonly cwd: string | undefined;
  private readonly timeoutMs: number;

  constructor(options: JcodeLlmCpuOptions = {}) {
    this.argv = options.argv ?? JcodeLlmCpu.defaultArgs();
    this.cwd = options.cwd;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /** The pinned headless spawn invocation (research.md R4). */
  static defaultArgs(): string[] {
    return ["jcode", "run", "--json", "--quiet"];
  }

  run(prompt: string): Promise<LlmResult> {
    return new Promise((resolve, reject) => {
      const [bin, ...args] = this.argv;
      const child = spawn(bin, [...args, prompt], {
        cwd: this.cwd,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (d: string) => (stdout += d));
      child.stderr.on("data", (d: string) => (stderr += d));

      const timer = setTimeout(() => {
        child.kill();
        reject(new Error(`jcode run timed out after ${this.timeoutMs}ms`));
      }, this.timeoutMs);

      // ENOENT and friends (binary missing, spawn refused).
      child.on("error", (err: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        reject(
          new Error(
            `jcode run failed to spawn ${this.argv[0]}: ${err.message}. ` +
              "Is the jcode CLI installed and on PATH?",
          ),
        );
      });

      child.on("close", (code: number | null) => {
        clearTimeout(timer);
        if (code !== 0) {
          reject(
            new Error(
              `jcode run exited with code ${code ?? "signal"}: ${stderr.trim()}`,
            ),
          );
          return;
        }
        try {
          resolve(parseJcodeRunJson(stdout));
        } catch (err) {
          reject(err);
        }
      });
    });
  }
}

/**
 * Extract the result from `jcode run --json` stdout. Real CLI output may
 * contain status lines around the JSON (--quiet minimizes them), so the first
 * line that parses as an object with a `text` field wins.
 */
export function parseJcodeRunJson(stdout: string): LlmResult {
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: JcodeRunJson;
    try {
      parsed = JSON.parse(trimmed) as JcodeRunJson;
    } catch {
      continue; // not the JSON result line
    }
    if (typeof parsed.text !== "string") continue;
    const usage = parsed.usage;
    return {
      text: parsed.text,
      usage:
        usage && (usage.input_tokens !== undefined || usage.output_tokens !== undefined)
          ? {
              promptTokens: usage.input_tokens,
              completionTokens: usage.output_tokens,
            }
          : undefined,
    };
  }
  throw new Error(
    `jcode run returned non-JSON output (no {text} line found): ${stdout
      .trim()
      .slice(0, 300)}`,
  );
}
