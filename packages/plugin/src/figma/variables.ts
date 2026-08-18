import type { VariableMapping } from "@figma-free-mcp/contracts/protocol";

const kebab = (name: string) =>
  name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase().replace(/[^a-z0-9-]+/g, "-");

function hex(n: number) {
  return Math.round(n * 255).toString(16).padStart(2, "0");
}

function resolveValue(v: unknown): string | number {
  if (typeof v === "string" || typeof v === "number") return v;
  const c = v as { r: number; g: number; b: number } | null;
  if (c && typeof c.r === "number") return `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`;
  return JSON.stringify(v);
}

// FR-102: local variables + collections + mode values, mapped to CSS custom properties (FR-305).
export function getVariables() {
  const collections = figma.variables.getLocalVariableCollections();
  const variables: VariableMapping[] = figma.variables
    .getLocalVariables()
    .map((v) => {
      const collection = collections.find((c) => c.variableIds.includes(v.id));
      const modeId = collection?.defaultModeId;
      const value = modeId != null ? resolveValue(v.valuesByMode[modeId]) : "unset";
      return {
        figmaVariableId: v.id,
        name: v.name,
        value,
        cssVar: `--${kebab(v.name)}`,
      };
    })
    .filter((v) => v.value !== "unset");
  return {
    variables,
    collections: collections.map((c) => ({
      id: c.id,
      name: c.name,
      modes: c.modes.map((m) => ({ id: m.modeId, name: m.name })),
    })),
  };
}

// FR-103: text/effect/grid styles.
export function getStyles() {
  return {
    text: figma.getLocalTextStyles().map((s) => ({
      id: s.id,
      name: s.name,
      fontName: s.fontName,
      fontSize: s.fontSize,
    })),
    effects: figma.getLocalEffectStyles().map((s) => ({ id: s.id, name: s.name })),
    grids: figma.getLocalGridStyles().map((s) => ({ id: s.id, name: s.name })),
  };
}

// Local components/sets with their keys for create_component_instance.
export function getComponents() {
  const nodes = figma.root.findAllWithCriteria({
    types: ["COMPONENT", "COMPONENT_SET"],
  }) as (ComponentNode | ComponentSetNode)[];
  const sets = nodes
    .filter((n): n is ComponentSetNode => n.type === "COMPONENT_SET")
    .map((s) => ({
      id: s.id,
      key: s.key,
      name: s.name,
      type: "COMPONENT_SET" as const,
      variants: s.children.filter((c) => c.type === "COMPONENT").map((c) => c.name),
    }));
  const components = nodes
    .filter((n): n is ComponentNode => n.type === "COMPONENT")
    .map((c) => ({ id: c.id, key: c.key, name: c.name, type: "COMPONENT" as const }));
  return { components: [...sets, ...components] };
}