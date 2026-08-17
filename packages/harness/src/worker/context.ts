/**
 * Task 10 (FR-602, SC-022): compact working-set assembly.
 *
 * The worker is stateless: its entire Figma context comes from this compact
 * working set, recalled from HelixDB, never from conversation history
 * (FR-602/613). `assembleWorkingSet` builds five bounded sections:
 *
 *   1. top-3 Skill excerpts (vector+full-text recall on the brief) — the
 *      relevant skill, never the whole skills file (FR-613);
 *   2. top-3 prior Decision excerpts (the Task -> Decision chain, FR-614);
 *   3. a file snapshot summary (file + IN_FILE contents, one line);
 *   4. the command tail (caller-provided recent ops);
 *   5. one-line node handles the worker may reference (FR-605).
 *
 * The hard cap is enforced two ways, so the rendered text can never exceed
 * `WORKING_SET_MAX_CHARS` (~8k chars): each section is budget-clipped on
 * entry, and `fitSections` drops whole sections (file snapshot first — it is
 * the bulk and the lowest priority) when the composition still overflows.
 * The flatness gate (Task 13) asserts the same invariant end to end.
 */
import type { MemoryContext, MemoryHit, MemoryStore } from "../memory/store.js";
import { clip } from "./summarize.js";

/** Hard cap on the rendered working set (chars) — the compact-context budget. */
export const WORKING_SET_MAX_CHARS = 8000;

/** Top-k Skill excerpts to load into the working set (FR-613). */
export const SKILL_EXCERPTS_MAX = 3;
/** Top-k prior decisions to load into the working set (FR-614). */
export const DECISION_EXCERPTS_MAX = 3;

// Per-section content budgets (chars). With headers, the sum is just under
// WORKING_SET_MAX_CHARS; fitSections absorbs the header overhead.
const SKILL_EXCERPT_MAX_CHARS = 800;
const DECISION_EXCERPT_MAX_CHARS = 600;
const FILE_SNAPSHOT_MAX_CHARS = 2000;
const COMMAND_TAIL_MAX_CHARS = 1200;
const NODE_HANDLES_MAX_CHARS = 600;
const COMMAND_TAIL_ITEMS_MAX = 20;
const NODE_HANDLES_ITEMS_MAX = 20;
const SNAPSHOT_NAMES_MAX = 20;

/** The compact working set handed to the worker (SC-022). */
export interface WorkingSet {
  /** One-line file snapshot summary ("file <name>: N linked node(s) [...]"). */
  fileSnapshot: string;
  /** Top-k Skill excerpts (recall on the brief). */
  skillExcerpts: string[];
  /** Top-k prior Decision excerpts. */
  decisions: string[];
  /** Tail of recent commands (caller-provided). */
  commandTail: string[];
  /** One-line node handles the worker may reference. */
  nodeHandles: string[];
  /** Rendered, capped prompt section. */
  text: string;
  /** `text.length` (chars) — the enforcement metric for the ~8k cap. */
  chars: number;
}

export interface WorkingSetOptions {
  store: MemoryStore;
  /** The task brief; used as the recall query for skills. */
  brief: string;
  /** Optional Figma file reference to scope the file snapshot. */
  fileRef?: string;
  /** Tail of recent commands the caller wants in the working set. */
  commandTail?: readonly string[];
  /** One-line node handles the caller wants the worker to be able to use. */
  nodeHandles?: readonly string[];
}

/** Assemble the compact working set from HelixDB memory (caps enforced). */
export async function assembleWorkingSet(options: WorkingSetOptions): Promise<WorkingSet> {
  const { store, brief } = options;
  // Recall a slightly wider pool than the top-3 excerpt count so non-Skill
  // noise (Nodes/Decisions that match the brief) cannot crowd out the skills.
  // An empty brief has no query to rank by, so skip recall (skills stay empty)
  // instead of sending a blank query to the store.
  const query = brief.trim();
  const [ctx, hits] = await Promise.all([
    store.context(options.fileRef),
    query.length > 0 ? store.recall(brief, { k: SKILL_EXCERPTS_MAX * 3 }) : Promise.resolve([]),
  ]);

  const skillExcerpts = hits
    .filter((h) => h.label === "Skill")
    .slice(0, SKILL_EXCERPTS_MAX)
    .map((h) => clip(excerptOf(h), SKILL_EXCERPT_MAX_CHARS));
  const decisions = ctx.decisions
    .slice(0, DECISION_EXCERPTS_MAX)
    .map((h) => clip(excerptOf(h), DECISION_EXCERPT_MAX_CHARS));
  const fileSnapshot = clip(renderFileSnapshot(ctx, options.fileRef), FILE_SNAPSHOT_MAX_CHARS);
  const commandTail = (options.commandTail ?? [])
    .slice(0, COMMAND_TAIL_ITEMS_MAX)
    .map((c) => clip(c, COMMAND_TAIL_MAX_CHARS / COMMAND_TAIL_ITEMS_MAX));
  const nodeHandles = (options.nodeHandles ?? [])
    .slice(0, NODE_HANDLES_ITEMS_MAX)
    .map((h) => clip(h, NODE_HANDLES_MAX_CHARS / NODE_HANDLES_ITEMS_MAX));

  const text = fitSections([
    { title: "Skills", body: bullets(skillExcerpts) },
    { title: "Prior decisions", body: bullets(decisions) },
    { title: "Command tail", body: bullets(commandTail) },
    { title: "Node handles", body: bullets(nodeHandles) },
    // File is rendered last so fitSections drops it first when over budget
    // (bulk snapshot is the lowest-priority section).
    { title: "File", body: fileSnapshot },
  ]);

  return { fileSnapshot, skillExcerpts, decisions, commandTail, nodeHandles, text, chars: text.length };
}

/** One compact line per memory hit: `[Label #id] text-or-name`. The id is
 *  left-padded to a fixed width so the working set is byte-constant as memory
 *  accumulates (SC-021/022: flatness gate asserts contextBytes non-growing). */
function excerptOf(hit: MemoryHit): string {
  const text = String(hit.props.text ?? hit.props.name ?? "");
  return `[${hit.label} #${String(hit.id).padStart(6, "0")}] ${text}`.trim();
}

/** One-line file snapshot: name/ref, linked-node count, and first names. */
function renderFileSnapshot(ctx: MemoryContext, fileRef: string | undefined): string {
  if (ctx.file) {
    const name = String(ctx.file.props.name ?? ctx.file.props.ref ?? ctx.file.id);
    const names = ctx.contents
      .slice(0, SNAPSHOT_NAMES_MAX)
      .map((c) => String(c.props.name ?? c.label))
      .join(", ");
    return `file ${name}: ${ctx.contents.length} linked node(s) [${names}]`;
  }
  return `no file snapshot (fileRef=${fileRef ?? "none"}): ${ctx.tasks.length} task(s), ${ctx.decisions.length} decision(s) in memory`;
}

function bullets(items: string[]): string {
  return items.length === 0 ? "(none)" : items.map((i) => `- ${i}`).join("\n");
}

interface Section {
  title: string;
  body: string;
}

function renderSection(s: Section): string {
  return `## ${s.title}\n${s.body}`;
}

function joinedLength(sections: Section[], n: number): number {
  const bodies = sections.slice(0, n).reduce((a, s) => a + 4 + s.title.length + s.body.length, 0);
  return bodies + Math.max(0, n - 1); // n-1 "\n" separators
}

/**
 * Compose sections under WORKING_SET_MAX_CHARS. Sections are kept in order;
 * when the composition overflows, whole sections are dropped from the end
 * (lowest priority first). If even the surviving prefix overflows, it is
 * clipped — the cap is absolute.
 */
function fitSections(sections: Section[]): string {
  let end = sections.length;
  while (end > 1 && joinedLength(sections, end) > WORKING_SET_MAX_CHARS) end -= 1;
  const text = sections.slice(0, end).map(renderSection).join("\n");
  return text.length > WORKING_SET_MAX_CHARS ? clip(text, WORKING_SET_MAX_CHARS) : text;
}
