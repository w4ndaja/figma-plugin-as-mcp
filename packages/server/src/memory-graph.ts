/**
 * Automatic design-graph recorder (single-owner bridge).
 *
 * Every successful Figma tool result is ingested into the bridge-owned
 * HelixDB as the R5 design graph: `Node`/`Component` (and `Variable`, `Style`)
 * nodes plus `PARENT_OF` / `IN_FILE` edges. Upserts are idempotent by the
 * Figma node id (`figmaId` prop), so repeated reads never duplicate nodes:
 * edges are written only when the child node is first seen, which keeps the
 * graph a monotone "first-read" snapshot without edge-level queries.
 *
 * The bridge owns no embedder (offline guard, FR-502/503; vectors come from
 * thin clients): design nodes carry full-text-indexable props but no vector
 * companions, so `Node.name` semantic recall is empty while BM25 full-text
 * recall works. Task/Decision/Skill vectors are unaffected — they are written
 * by workers/clients with pre-computed vectors.
 *
 * Recorder failures never fail the originating tool: `record()` is called
 * fire-and-forget by the Router and swallows errors, because the Figma result
 * is already delivered to the caller by then.
 */
import type { MemoryKind, MemoryStore } from "@figma-free-mcp/harness/memory";

/** Per-call node budget: a deep design tree is snapshotted, not exhaustively copied. */
const NODE_CAP = 500;

/** Tools whose result is a DesignContext tree (or array of trees). */
const TREE_TOOLS = new Set(["get_design_context", "get_selection", "get_metadata"]);

type NodeLike = {
  id?: unknown;
  name?: unknown;
  type?: unknown;
  children?: unknown;
  key?: unknown;
  value?: unknown;
  cssVar?: unknown;
};

const isComponentType = (type: unknown): boolean =>
  type === "COMPONENT" || type === "COMPONENT_SET";

export class GraphRecorder {
  constructor(private readonly store: MemoryStore) {}

  /** Ingest a successful tool result. Never throws to the caller. */
  async record(tool: string, params: Record<string, unknown>, data: unknown): Promise<void> {
    try {
      const fileRef =
        typeof params.fileRef === "string"
          ? params.fileRef
          : typeof params.fileKey === "string"
            ? params.fileKey
            : undefined;
      if (TREE_TOOLS.has(tool)) {
        await this.ingestTrees(data, fileRef);
      } else if (tool === "get_page_children") {
        await this.ingestCollected(
          ((data as { children?: unknown[] })?.children ?? []).map((c) => c as NodeLike),
          "id",
          "Node",
          fileRef,
        );
      } else if (tool === "get_variables") {
        // VariableMapping[] — the true plugin shape (variables.ts).
        await this.ingestCollected(
          ((data as { variables?: unknown[] })?.variables ?? []).map((v) => v as NodeLike),
          "figmaVariableId",
          "Variable",
        );
      } else if (tool === "get_styles") {
        // { text, effects, grids } — each entry carries `id` (styles.ts).
        const d = data as { text?: unknown[]; effects?: unknown[]; grids?: unknown[] };
        await this.ingestCollected(
          [...(d.text ?? []), ...(d.effects ?? []), ...(d.grids ?? [])].map((s) => s as NodeLike),
          "id",
          "Style",
        );
      } else if (tool === "get_components") {
        // { components: [{ id, key, name, type }] } — id is the node id (variables.ts).
        await this.ingestCollected(
          ((data as { components?: unknown[] })?.components ?? []).map((c) => c as NodeLike),
          "id",
          "Component",
        );
      }
      // Write tools are deliberately not recorded: the graph is a read
      // snapshot, and agent-created nodes enter it on the next read.
    } catch {
      // Fire-and-forget: never fail the tool whose result we are persisting.
    }
  }

  // ---- tree ingestion (DesignContext) ------------------------------------

  private async ingestTrees(data: unknown, fileRef?: string): Promise<void> {
    const roots: unknown[] = Array.isArray(data)
      ? data
      : Array.isArray((data as { nodes?: unknown[] })?.nodes)
        ? (data as { nodes: unknown[] }).nodes
        : data && typeof data === "object"
          ? [data]
          : [];
    const file = fileRef ? await this.ensureNode("File", { figmaId: fileRef, name: fileRef, ref: fileRef }) : null;
    let budget = NODE_CAP;

    const stack: { node: NodeLike; parent: number | bigint | null }[] = [];
    for (const root of roots) {
      if (root && typeof root === "object") stack.push({ node: root as NodeLike, parent: null });
    }
    while (stack.length > 0 && budget-- > 0) {
      const { node, parent } = stack.pop()!;
      if (typeof node.id !== "string" || typeof node.name !== "string") continue;
      const label: MemoryKind = isComponentType(node.type) ? "Component" : "Node";
      const created = await this.upsert(label, {
        figmaId: node.id,
        name: node.name,
        ...(typeof node.type === "string" ? { type: node.type } : {}),
        ...(file ? { file: file.figmaId } : {}),
      });
      // Edges are written only when the child is first seen (idempotent graph).
      if (created) {
        if (parent !== null) {
          await this.linkOnce(parent, created.id, "PARENT_OF");
        }
        if (file) {
          await this.linkOnce(created.id, file.id, "IN_FILE");
        }
      }
      const children = Array.isArray(node.children) ? node.children : [];
      for (const child of children) {
        if (child && typeof child === "object") {
          stack.push({ node: child as NodeLike, parent: created.id });
        }
      }
    }
  }

  // ---- shallow ingestion (variables / styles / components / pages) --------

  private async ingestCollected(
    nodes: NodeLike[],
    idKey: string,
    label: MemoryKind,
    fileRef?: string,
  ): Promise<void> {
    const file = fileRef ? await this.ensureNode("File", { figmaId: fileRef, name: fileRef, ref: fileRef }) : null;
    for (const node of nodes.slice(0, NODE_CAP)) {
      const id = (node as Record<string, unknown>)[idKey];
      if (typeof id !== "string" || id.length === 0 || typeof node.name !== "string") continue;
      const props: Record<string, unknown> = {
        figmaId: id,
        name: node.name,
        ...(typeof node.type === "string" ? { type: node.type } : {}),
        ...(node.key !== undefined ? { key: node.key } : {}),
        ...(node.value !== undefined ? { value: node.value } : {}),
        ...(node.cssVar !== undefined ? { cssVar: node.cssVar } : {}),
        ...(file ? { file: file.figmaId } : {}),
      };
      const created = await this.upsert(label, props);
      if (created && file) {
        await this.linkOnce(created.id, file.id, "IN_FILE");
      }
    }
  }

  // ---- idempotent upserts --------------------------------------------------

  private async ensureNode(
    label: MemoryKind,
    props: Record<string, unknown>,
  ): Promise<{ id: number | bigint; figmaId: string }> {
    const { id, created } = await this.upsert(label, props);
    return { id, figmaId: String(props.figmaId) };
  }

  private async upsert(
    label: MemoryKind,
    props: Record<string, unknown>,
  ): Promise<{ id: number | bigint; created: boolean }> {
    const figmaId = String(props.figmaId);
    const existing = await this.store.findByProp(label, "figmaId", figmaId);
    if (existing) return { id: existing.id, created: false };
    const { id } = await this.store.record(label, props);
    return { id, created: true };
  }

  private async linkOnce(from: number | bigint, to: number | bigint, label: "PARENT_OF" | "IN_FILE"): Promise<void> {
    // Edges are only created on first sight of the child; a repeat visit is a
    // no-op by construction, so plain link() is enough (no edge dedup query).
    await this.store.link(from, to, label, {});
  }
}
