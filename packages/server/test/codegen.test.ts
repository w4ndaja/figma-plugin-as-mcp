import { describe, it, expect } from "vitest";
import { designToEl, layoutToCss, mapVariables } from "../src/codegen/mappers";
import { toReactRoot } from "../src/codegen/react";
import { toVueSfc } from "../src/codegen/vue";
import { toHtmlPage } from "../src/codegen/html";
import type { DesignContext, VariableMapping } from "@figma-free-mcp/contracts";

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
});