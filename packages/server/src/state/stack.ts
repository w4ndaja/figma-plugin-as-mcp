export type UndoEntry = {
  id: string;
  tool: string;
  params: Record<string, unknown>;
  result?: {
    createdIds?: string[];
    cloneId?: string;
    cloneIds?: string[];
    prior?: Record<string, unknown>;
  };
};

// ponytail: in-memory, per-session command stack (FR-403). Capped FIFO; undo is best-effort
// (deletes created/cloned nodes, re-applies prior fill/layout snapshots). Delete-node itself is
// not restorable without full node serialization, so its undo is a no-op with a warning.
export class CommandStack {
  private entries: UndoEntry[] = [];

  constructor(private cap = 50) {}

  push(entry: UndoEntry) {
    this.entries.push(entry);
    if (this.entries.length > this.cap) this.entries.shift();
  }

  pop(): UndoEntry | null {
    return this.entries.pop() ?? null;
  }

  get size() {
    return this.entries.length;
  }

  clear() {
    this.entries = [];
  }
}