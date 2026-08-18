import type {
  AutoLayout,
  DesignContext,
  Effect,
  Paint,
} from "@figma-free-mcp/contracts/protocol";

// Minimal structural node shape consumed by the pure normalizer — unit-testable without Figma.
export type DesignSourceNode = {
  id: string;
  name: string;
  type: string;
  bounds: { x: number; y: number; width: number; height: number };
  fills: Paint[];
  strokes: Paint[];
  effects: Effect[];
  characters?: string;
  fontFamily?: string;
  fontWeight?: number;
  fontSize?: number;
  lineHeight?: number;
  alignHorizontal?: "LEFT" | "CENTER" | "RIGHT" | "JUSTIFIED";
  alignVertical?: "TOP" | "CENTER" | "BOTTOM";
  layout: AutoLayout | null;
  variableBindings: Record<string, string>;
  children: DesignSourceNode[];
};

export function normalizeNode(source: DesignSourceNode, maxDepth: number): { nodes: DesignContext[]; truncated: boolean } {
  let truncated = false;
  const walk = (s: DesignSourceNode, depth: number): DesignContext => {
    const atCap = depth >= maxDepth;
    if (atCap && s.children.length > 0) truncated = true;
    return {
      id: s.id,
      name: s.name,
      type: s.type,
      bounds: s.bounds,
      fills: s.fills,
      strokes: s.strokes,
      effects: s.effects,
      text:
        s.characters != null
          ? {
              characters: s.characters,
              fontFamily: s.fontFamily ?? "Inter",
              fontSize: s.fontSize ?? 16,
              fontWeight: s.fontWeight ?? 400,
              lineHeight: s.lineHeight ?? (s.fontSize ?? 16) * 1.5,
              alignHorizontal: s.alignHorizontal ?? "LEFT",
              alignVertical: s.alignVertical ?? "TOP",
            }
          : null,
      layout: s.layout,
      variableBindings: s.variableBindings,
      children: atCap ? [] : s.children.map((c) => walk(c, depth + 1)),
    };
  };
  return { nodes: [walk(source, 0)], truncated };
}

const WEIGHTS: Record<string, number> = {
  Thin: 100,
  Light: 300,
  Regular: 400,
  Medium: 500,
  "Semi Bold": 600,
  SemiBold: 600,
  Bold: 700,
  "Extra Bold": 800,
  ExtraBold: 800,
  Black: 900,
};

function weightFromStyle(style: string): number {
  const n = parseInt(style, 10);
  return Number.isNaN(n) ? (WEIGHTS[style] ?? 400) : n;
}

// Structural subset of the Figma plugin Paint types — kept local so read.ts stays unit-testable without the full Figma global surface.
type FigmaPaint = {
  type: string;
  color?: { r: number; g: number; b: number };
  opacity?: number;
  gradientStops?: { position: number; color: { r: number; g: number; b: number; a: number } }[];
};

function paintToPlain(paint: FigmaPaint): Paint | null {
  switch (paint.type) {
    case "SOLID":
      return paint.color
        ? { type: "SOLID", color: { r: paint.color.r, g: paint.color.g, b: paint.color.b }, opacity: paint.opacity }
        : null;
    case "GRADIENT_LINEAR":
    case "GRADIENT_RADIAL":
    case "GRADIENT_ANGLE":
      return paint.gradientStops
        ? {
            type: paint.type as "GRADIENT_LINEAR" | "GRADIENT_RADIAL" | "GRADIENT_ANGLE",
            stops: paint.gradientStops.map((s) => ({
              pos: s.position,
              color: { r: s.color.r, g: s.color.g, b: s.color.b, a: s.color.a },
            })),
          }
        : null;
    case "IMAGE":
      return { type: "IMAGE" };
    default:
      return null;
  }
}

type FigmaEffect = {
  type: string;
  color?: { r: number; g: number; b: number; a: number };
  offset?: { x: number; y: number };
  radius?: number;
};

function effectToPlain(effect: FigmaEffect): Effect | null {
  switch (effect.type) {
    case "DROP_SHADOW":
    case "INNER_SHADOW":
      return effect.color && effect.offset
        ? {
            type: effect.type as "DROP_SHADOW" | "INNER_SHADOW",
            color: { r: effect.color.r, g: effect.color.g, b: effect.color.b, a: effect.color.a },
            offset: { x: effect.offset.x, y: effect.offset.y },
            radius: effect.radius ?? 0,
          }
        : null;
    case "LAYER_BLUR":
    case "BACKGROUND_BLUR":
      return { type: "LAYER_BLUR", radius: effect.radius ?? 0 };
    default:
      return null;
  }
}

function asLayout(node: any): AutoLayout | null {
  const mode = node.layoutMode;
  if (!mode || mode === "NONE") return null;
  return {
    mode: mode === "HORIZONTAL" ? "HORIZONTAL" : "VERTICAL",
    itemSpacing: node.itemSpacing ?? 0,
    padding: {
      top: node.paddingTop ?? 0,
      right: node.paddingRight ?? 0,
      bottom: node.paddingBottom ?? 0,
      left: node.paddingLeft ?? 0,
    },
    primaryAxisAlignItems: node.primaryAxisAlignItems ?? "MIN",
    counterAxisAlignItems: node.counterAxisAlignItems ?? "MIN",
  };
}

function fromFigma(node: SceneNode): DesignSourceNode {
  const n = node as any;
  const b = n.absoluteBoundingBox ?? { x: 0, y: 0, width: 0, height: 0 };
  const fills = Array.isArray(n.fills) ? (n.fills.map(paintToPlain).filter(Boolean) as Paint[]) : [];
  const strokes = Array.isArray(n.strokes) ? (n.strokes.map(paintToPlain).filter(Boolean) as Paint[]) : [];
  const effects = Array.isArray(n.effects) ? (n.effects.map(effectToPlain).filter(Boolean) as Effect[]) : [];
  const isText = node.type === "TEXT";
  const bindings: Record<string, string> = {};
  const bv = n.boundVariables as Record<string, unknown> | undefined;
  if (bv?.fills && typeof bv.fills === "string") bindings.fill = bv.fills;
  const children = Array.isArray(n.children) ? (n.children as SceneNode[]).map(fromFigma) : [];
  return {
    id: node.id,
    name: node.name,
    type: node.type,
    bounds: { x: b.x, y: b.y, width: b.width, height: b.height },
    fills,
    strokes,
    effects,
    layout: asLayout(n),
    variableBindings: bindings,
    characters: isText ? n.characters : undefined,
    fontFamily: isText ? n.fontName?.family : undefined,
    fontWeight: isText ? weightFromStyle(n.fontName?.style ?? "Regular") : undefined,
    fontSize: isText ? n.fontSize : undefined,
    lineHeight:
      isText && n.lineHeight?.unit === "PIXELS" ? (n.lineHeight.value as number) : undefined,
    alignHorizontal: isText ? n.textAlignHorizontal : undefined,
    alignVertical: isText ? n.textAlignVertical : undefined,
    children,
  };
}

export function readSelection(maxDepth = 50) {
  const sources = figma.currentPage.selection.map(fromFigma);
  const built = sources.map((s) => normalizeNode(s, maxDepth));
  return {
    nodes: built.flatMap((r) => r.nodes),
    truncated: built.some((r) => r.truncated),
  };
}

export function readNodeById(nodeId: string, maxDepth = 50) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw Object.assign(new Error(`Node not found: ${nodeId}`), { code: "NODE_NOT_FOUND" });
  const r = normalizeNode(fromFigma(node as SceneNode), maxDepth);
  return { nodes: r.nodes, truncated: r.truncated };
}

export function readMetadata(nodeId?: string) {
  const roots = nodeId ? ([figma.getNodeById(nodeId)].filter(Boolean) as SceneNode[]) : figma.currentPage.selection;
  const walk = (n: SceneNode): any => ({
    id: n.id,
    name: n.name,
    type: n.type,
    bounds: n.absoluteBoundingBox ?? null,
    children: Array.isArray((n as any).children) ? ((n as any).children as SceneNode[]).map(walk) : [],
  });
  return { nodes: roots.map(walk) };
}

// Top-level nodes on the current page — lets the AI survey and clean up a flat layer.
export function getPageChildren() {
  const children = figma.currentPage.children.map((n) => ({
    id: n.id,
    name: n.name,
    type: n.type,
    x: n.x,
    y: n.y,
    width: n.width,
    height: n.height,
  }));
  return { pageId: figma.currentPage.id, pageName: figma.currentPage.name, children };
}

export async function readScreenshot(nodeId: string, format: "png" | "jpg" | "svg", scale = 1) {
  const node = figma.getNodeById(nodeId);
  if (!node || !("exportAsync" in node)) {
    throw Object.assign(new Error(`Node not found or not exportable: ${nodeId}`), {
      code: "NODE_NOT_FOUND",
    });
  }
  const bytes = await (node as any).exportAsync(
    format === "svg"
      ? { format: "SVG" }
      : { format: format === "jpg" ? "JPG" : "PNG", constraint: { type: "SCALE", value: scale } },
  );
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return { format, base64: btoa(binary) };
}