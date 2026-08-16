import type { AutoLayout, DesignContext, Paint, VariableMapping } from "@figma-free-mcp/contracts";

// Intermediate element tree shared by all framework renderers (FR-304 flexbox mapping).
export type El = {
  tag: string;
  text?: string;
  style: Record<string, string>;
  children: El[];
};

const hex = (n: number) => Math.round(n * 255).toString(16).padStart(2, "0");
const rgb = (c: { r: number; g: number; b: number }) =>
  `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`;
const rgba = (c: { r: number; g: number; b: number; a: number }) =>
  `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${c.a})`;

function paintToCss(paint: Paint): Record<string, string> {
  switch (paint.type) {
    case "SOLID":
      return { background: paint.opacity != null ? rgba({ ...paint.color, a: paint.opacity }) : rgb(paint.color) };
    case "GRADIENT_LINEAR":
    case "GRADIENT_RADIAL":
    case "GRADIENT_ANGLE": {
      const stops = paint.stops
        .map((s) => `${rgba(s.color)} ${s.pos * 100}%`)
        .join(", ");
      return { background: `linear-gradient(${stops})` };
    }
    case "IMAGE":
      return paint.imageUrl ? { backgroundImage: `url("${paint.imageUrl}")` } : {};
  }
}

export function layoutToCss(layout: AutoLayout): Record<string, string> {
  const s: Record<string, string> = { display: "flex" };
  s["flex-direction"] = layout.mode === "HORIZONTAL" ? "row" : "column";
  if (layout.itemSpacing > 0) s.gap = `${layout.itemSpacing}px`;
  const p = layout.padding;
  s.padding = `${p.top}px ${p.right}px ${p.bottom}px ${p.left}px`;
  const jc: Record<AutoLayout["primaryAxisAlignItems"], string> = {
    MIN: "flex-start",
    CENTER: "center",
    MAX: "flex-end",
    SPACE_BETWEEN: "space-between",
  };
  const ai: Record<AutoLayout["counterAxisAlignItems"], string> = {
    MIN: "flex-start",
    CENTER: "center",
    MAX: "flex-end",
    BASELINE: "baseline",
  };
  s["justify-content"] = jc[layout.primaryAxisAlignItems];
  s["align-items"] = ai[layout.counterAxisAlignItems];
  return s;
}

export function textToCss(ctx: DesignContext): Record<string, string> {
  const t = ctx.text;
  if (!t) return {};
  return {
    "font-family": t.fontFamily,
    "font-size": `${t.fontSize}px`,
    "font-weight": String(t.fontWeight),
    "line-height": `${t.lineHeight}px`,
    "text-align": t.alignHorizontal.toLowerCase(),
    color: "#000000",
  };
}

export function designToEl(ctx: DesignContext): El {
  const style: Record<string, string> = {};
  for (const fill of ctx.fills ?? []) Object.assign(style, paintToCss(fill));
  if (ctx.layout && ctx.layout.mode !== "NONE") Object.assign(style, layoutToCss(ctx.layout));
  if (ctx.text) Object.assign(style, textToCss(ctx));

  if (ctx.text) {
    return { tag: "p", text: ctx.text.characters, style, children: [] };
  }
  return {
    tag: "div",
    style,
    children: (ctx.children ?? []).map(designToEl),
  };
}

const kebab = (name: string) =>
  name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase().replace(/[^a-z0-9-]+/g, "-");

// FR-305: Figma variable bindings → CSS custom properties. Returns { cssVars: "…", varRefs: Record<prop,var()> }.
export function mapVariables(
  bindings: Record<string, string> | null | undefined,
  variables: VariableMapping[],
) {
  const byId = new Map(variables.map((v) => [v.figmaVariableId, v]));
  const varRefs: Record<string, string> = {};
  const root: string[] = [];
  // Live-E2E finding (Task 15): DesignContext root may lack variableBindings
  // (bindings live per-node), so tolerate undefined instead of throwing.
  for (const [prop, variableId] of Object.entries(bindings ?? {})) {
    const v = byId.get(variableId);
    if (!v) continue;
    const name = kebab(v.name);
    root.push(`  --${name}: ${v.value};`);
    const cssProp = prop === "fill" ? "background" : prop;
    varRefs[cssProp] = `var(--${name})`;
  }
  return { cssVars: `:root {\n${root.join("\n")}\n}`, varRefs };
}
