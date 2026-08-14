import { describe, it, expect } from "vitest";
import { normalizeNode, type DesignSourceNode } from "../../plugin/src/figma/read";
import type { DesignContext } from "@figma-free-mcp/contracts";

function node(over: Partial<DesignSourceNode> = {}): DesignSourceNode {
  return {
    id: "1:1",
    name: "Root",
    type: "FRAME",
    bounds: { x: 0, y: 0, width: 100, height: 100 },
    fills: [],
    strokes: [],
    effects: [],
    layout: null,
    variableBindings: {},
    children: [],
    ...over,
  };
}

describe("normalizeNode (US1)", () => {
  it("normalizes bounds, fills, text and layout", () => {
    const src = node({
      fills: [{ type: "SOLID", color: { r: 1, g: 0, b: 0 } }],
      layout: { mode: "VERTICAL", itemSpacing: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, primaryAxisAlignItems: "CENTER", counterAxisAlignItems: "MAX" },
      children: [node({ id: "1:2", type: "TEXT", characters: "Hi", fontSize: 14, fontWeight: 500 })],
    });
    const { nodes } = normalizeNode(src, 50);
    const root = nodes[0] as DesignContext;
    expect(root.fills[0]).toMatchObject({ type: "SOLID", color: { r: 1, g: 0, b: 0 } });
    expect(root.layout?.mode).toBe("VERTICAL");
    const txt = root.children[0];
    expect(txt.type).toBe("TEXT");
    expect(txt.text).toMatchObject({ characters: "Hi", fontFamily: "Inter", fontSize: 14, fontWeight: 500 });
  });

  it("caps depth and flags truncation", () => {
    const deep = node({ children: [node({ children: [node({})] })] });
    expect(normalizeNode(deep, 1).truncated).toBe(true);
    const walked = normalizeNode(deep, 1).nodes[0];
    expect(walked.children).toHaveLength(1);
    expect((walked.children[0] as DesignContext).children).toHaveLength(0);
  });
});