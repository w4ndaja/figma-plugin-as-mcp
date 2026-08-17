/**
 * In-process lifecycle state for the most recent `figma.task` run.
 *
 * `figma.task` launches the worker without awaiting it (the worker needs a
 * real LLM roundtrip, which can exceed a 30s MCP client window), then returns
 * immediately with `started: true`. `figma.status` renders this shared state so
 * the main session can poll: running -> finished with summary / failed with
 * reason. The worker's Task -> Decision chain persists to memory (FR-614)
 * independent of this ephemeral state.
 */
export interface ActiveRun {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  summary: unknown;
  error: string | null;
}

const state: ActiveRun = {
  running: false,
  startedAt: null,
  finishedAt: null,
  summary: null,
  error: null,
};

export function getActiveRun(): ActiveRun {
  return { ...state };
}

export function markStarted(): ActiveRun {
  state.running = true;
  state.startedAt = new Date().toISOString();
  state.finishedAt = null;
  state.summary = null;
  state.error = null;
  return getActiveRun();
}

export function markFinished(summary: unknown): ActiveRun {
  state.running = false;
  state.finishedAt = new Date().toISOString();
  state.summary = summary;
  return getActiveRun();
}

export function markFailed(error: string): ActiveRun {
  state.running = false;
  state.finishedAt = new Date().toISOString();
  state.error = error;
  return getActiveRun();
}
