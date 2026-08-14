import { describe, it, expect } from "vitest";
import {
  parseParams,
  validateBatchOp,
  isWriteTool,
  WRITE_TOOL_NAMES,
  encode,
  decode,
  PROTOCOL_VERSION,
} from "@figma-free-mcp/contracts";

describe("tool-schemas", () => {
  it("parses valid read params", () => {
    expect(parseParams("get_selection", { maxDepth: 10 })).toEqual({ maxDepth: 10 });
    expect(parseParams("get_design_context", { nodeId: "1:2" })).toEqual({ nodeId: "1:2" });
  });

  it("defaults screenshot format and scale bounds", () => {
    expect(parseParams("get_screenshot", { nodeId: "1:2" })).toMatchObject({
      nodeId: "1:2",
      format: "png",
    });
    expect(() => parseParams("get_screenshot", { nodeId: "1:2", scale: 5 })).toThrow();
  });

  it("rejects unknown tools", () => {
    expect(() => parseParams("nope", {})).toThrow("Unknown tool");
  });

  it("requires confirm on write tools", () => {
    expect(() => parseParams("create_frame", { x: 0, y: 0, width: 10, height: 10 })).toThrow();
    expect(
      parseParams("create_frame", { x: 0, y: 0, width: 10, height: 10, confirm: true }),
    ).toMatchObject({ confirm: true });
  });

  it("validates batch ops against per-op schemas", () => {
    const op = validateBatchOp({
      tool: "create_text",
      params: { characters: "hi", x: 0, y: 0, fontSize: 12 },
    });
    expect(op.tool).toBe("create_text");
    expect(op.params).toMatchObject({ characters: "hi", fontSize: 12 });
    expect(() => validateBatchOp({ tool: "create_shape", params: { type: "BOGUS" } })).toThrow();
  });

  it("flags all write tools", () => {
    for (const name of WRITE_TOOL_NAMES) expect(isWriteTool(name)).toBe(true);
    expect(isWriteTool("get_selection")).toBe(false);
  });

  it("parses design-system write tools with confirm", () => {
    expect(
      parseParams("create_component_instance", { componentKey: "abc123", x: 0, y: 0, confirm: true }),
    ).toMatchObject({ componentKey: "abc123" });
    expect(parseParams("set_variable", { nodeId: "1:2", property: "fill", variableId: "V:1", confirm: true }))
      .toMatchObject({ property: "fill" });
    expect(parseParams("apply_style", { nodeId: "1:2", kind: "text", styleId: "S:1", confirm: true }))
      .toMatchObject({ kind: "text" });
    expect(() => parseParams("create_component_instance", { componentKey: "", confirm: true })).toThrow();
    expect(() => parseParams("set_variable", { nodeId: "1:2", property: "bogus", variableId: "V", confirm: true })).toThrow();
    // batch validates against confirm-less base schemas
    const op = validateBatchOp({
      tool: "set_variable",
      params: { nodeId: "1:2", property: "opacity", variableId: "V:2" },
    });
    expect(op.tool).toBe("set_variable");
    expect(parseParams("set_constraints", { nodeId: "1:2", layoutAlign: "FILL", layoutGrow: 1, confirm: true }))
      .toMatchObject({ layoutAlign: "FILL", layoutGrow: 1 });
    expect(parseParams("set_effect", { nodeId: "1:2", effects: [], confirm: true })).toMatchObject({ effects: [] });
    expect(parseParams("set_effect", { nodeId: "1:2", effects: [{ type: "DROP_SHADOW", visible: true }], confirm: true }))
      .toMatchObject({ effects: [{ type: "DROP_SHADOW" }] });
    expect(() => parseParams("set_effect", { nodeId: "1:2", effects: "nope", confirm: true })).toThrow();
    // layout + text polish fields parse on create ops
    expect(
      parseParams("create_text", {
        characters: "hi", x: 0, y: 0, lineHeight: "AUTO", textCase: "UPPER", layoutAlign: "STRETCH", layoutGrow: 1, confirm: true,
      }),
    ).toMatchObject({ lineHeight: "AUTO", textCase: "UPPER", layoutAlign: "STRETCH", layoutGrow: 1 });
    expect(
      parseParams("create_frame", { x: 0, y: 0, width: 10, height: 10, counterAxisSizing: "AUTO", confirm: true }),
    ).toMatchObject({ counterAxisSizing: "AUTO" });
  });
});

describe("message codec", () => {
  it("round-trips a request frame", () => {
    const msg = {
      version: PROTOCOL_VERSION,
      type: "request",
      id: "m1",
      peerId: "p1",
      requestId: "r1",
      command: { tool: "get_selection", params: {} },
      confirm: false,
    } as const;
    expect(decode(encode(msg))).toEqual(msg);
  });

  it("rejects version mismatches", () => {
    expect(() => decode(encode({ version: 99, type: "register", id: "x", name: "n" }))).toThrow(
      "version",
    );
  });

  it("rejects malformed frames", () => {
    expect(() => decode("not json")).toThrow();
    expect(() => decode('{"id":"x"}')).toThrow(/Malformed/);
  });
});