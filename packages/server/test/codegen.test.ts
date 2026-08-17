import { describe, it, expect } from "vitest";
import { designToEl, layoutToCss, mapVariables } from "../src/codegen/mappers";
import { toReactRoot } from "../src/codegen/react";
import { toVueSfc } from "../src/codegen/vue";
import { toHtmlPage } from "../src/codegen/html";
import { contextFor } from "../src/tools/codegen";
import type { Router } from "../src/bridge/router";
import type { DesignContext, VariableMapping } from "@figma-free-mcp/contracts";

const routerStub = (data: unknown) =>
  ({ call: async () => ({ ok: true, data }) }) as unknown as Router;

const ctx: DesignContext = {
  id: "1:1",
  name: "Card",
  type: "FRAME",
  bounds: { x: 0, y: 0, width: 120, height: 80 },
  fills: [{ type: "SOLID", color: { r: 1, g: 1, b: 1 } }],
  strokes: [],
  effects: [],
  text: null,
  layout: {
    mode: "VERTICAL",
    itemSpacing: 12,
    padding: { top: 16, right: 16, bottom: 16, left: 16 },
    primaryAxisAlignItems: "CENTER",
    counterAxisAlignItems: "MIN",
  },
  variableBindings: { fill: "VAR:1" },
  children: [
    {
      id: "1:2",
      name: "Title",
      type: "TEXT",
      bounds: { x: 0, y: 0, width: 80, height: 20 },
      fills: [],
      strokes: [],
      effects: [],
      text: { characters: "Hello", fontFamily: "Inter", fontSize: 14, fontWeight: 600, lineHeight: 20, alignHorizontal: "LEFT", alignVertical: "TOP" },
      layout: null,
      variableBindings: {},
      children: [],
    },
  ],
};

describe("codegen mappers (US4)", () => {
  it("maps auto-layout to flexbox CSS (FR-304)", () => {
    const css = layoutToCss(ctx.layout!);
    expect(css["display"]).toBe("flex");
    expect(css["flex-direction"]).toBe("column");
    expect(css["gap"]).toBe("12px");
    expect(css["padding"]).toBe("16px 16px 16px 16px");
    expect(css["justify-content"]).toBe("center");
    expect(css["align-items"]).toBe("flex-start");
  });

  it("builds element tree from DesignContext", () => {
    const el = designToEl(ctx);
    expect(el.tag).toBe("div");
    expect(el.style["flex-direction"]).toBe("column");
    expect(el.children[0].text).toBe("Hello");
    expect(el.children[0].style["font-size"]).toBe("14px");
  });

  it("maps variables to CSS custom properties (FR-305)", () => {
    const vars: VariableMapping[] = [{ figmaVariableId: "VAR:1", name: "BrandPrimary", value: "#ff0000", cssVar: "--brand-primary" }];
    const { cssVars, varRefs } = mapVariables(ctx.variableBindings, vars);
    expect(cssVars).toContain("--brand-primary: #ff0000");
    expect(varRefs["background"]).toBe("var(--brand-primary)");
  });

  it("renders react JSX with Tailwind classes (FR-301)", () => {
    const code = toReactRoot(designToEl(ctx), true);
    expect(code).toContain("flex-col");
    expect(code).toContain("gap-[12px]");
    expect(code).toContain("p-[16px_16px_16px_16px]");
    expect(code).toContain("Hello");
  });

  it("renders a vue SFC (FR-302)", () => {
    expect(toVueSfc(designToEl(ctx))).toContain("<template>");
  });

  it("renders semantic HTML (FR-303)", () => {
    const page = toHtmlPage(designToEl(ctx));
    expect(page).toContain("<!doctype html>");
    expect(page).toContain("display: flex");
    expect(page).toContain("Hello");
  });

  // Live-E2E findings (Task 15): sparse DesignContext nodes from the real plugin.
  it("tolerates undefined fills on a node", () => {
    const sparse = { ...ctx, fills: undefined } as unknown as DesignContext;
    const el = designToEl(sparse);
    expect(el.tag).toBe("div");
    expect(el.style["background"]).toBeUndefined();
  });

  it("tolerates undefined children on a leaf node", () => {
    const sparse = { ...ctx, children: undefined } as unknown as DesignContext;
    const el = designToEl(sparse);
    expect(el.children).toEqual([]);
  });

  it("tolerates undefined variable bindings at the root (mapVariables)", () => {
    const { cssVars, varRefs } = mapVariables(undefined, []);
    expect(cssVars).toBe(":root {\n\n}");
    expect(varRefs).toEqual({});
  });

  it("unwraps { nodes: [...] } from get_design_context before mapping", async () => {
    const res = await contextFor(routerStub({ nodes: [ctx] }), "1:1");
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.ctx.name).toBe("Card");
  });

  it("fails cleanly when get_design_context returns no node", async () => {
    const res = await contextFor(routerStub({ nodes: [] }), "1:1");
    expect(res.ok).toBe(false);
  });
});