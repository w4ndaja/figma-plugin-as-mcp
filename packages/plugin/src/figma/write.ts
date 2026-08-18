import type { AutoLayout, Paint, RGB } from "@figma-free-mcp/contracts/protocol";

function rgb(figmaColor: RGB) {
  return { r: figmaColor.r, g: figmaColor.g, b: figmaColor.b };
}

function paintToFigma(paint: Paint): Paint | null {
  if (paint.type === "SOLID") {
    return { type: "SOLID", color: rgb(paint.color), opacity: paint.opacity ?? 1 };
  }
  if (paint.type.startsWith("GRADIENT")) {
    const gradient = paint as {
      type: string;
      stops: { pos: number; color: RGB & { a?: number } }[];
    };
    return {
      type: gradient.type,
      gradientStops: gradient.stops.map((s) => ({
        position: s.pos,
        color: { ...rgb(s.color), a: s.color.a ?? 1 },
      })),
      gradientTransform: [
        [1, 0, 0],
        [0, 1, 0],
      ],
    } as Paint;
  }
  return null; // IMAGE fills unsupported on write — needs a Figma imageHash, not a URL.
}

function requireNode(nodeId: string): SceneNode {
  const node = figma.getNodeById(nodeId);
  if (!node) throw Object.assign(new Error(`Node not found: ${nodeId}`), { code: "NODE_NOT_FOUND" });
  return node as SceneNode;
}

// FR-208b: nest a created node under parentId (relative coords) instead of the page root.
function attach(node: SceneNode, parentId?: string) {
  if (parentId) {
    const parent = requireNode(parentId) as SceneNode & { appendChild?: (c: SceneNode) => void };
    if (typeof parent.appendChild !== "function") {
      throw Object.assign(new Error(`Cannot nest into node type ${parent.type}`), {
        code: "BAD_PARENT",
        suggestion: "parent must be a FRAME/COMPONENT/INSTANCE/GROUP/SECTION container.",
      });
    }
    parent.appendChild(node);
  } else {
    figma.currentPage.appendChild(node);
  }
}

function applyLayout(node: FrameNode, layout: AutoLayout) {
  node.layoutMode = layout.mode === "HORIZONTAL" ? "HORIZONTAL" : "VERTICAL";
  node.itemSpacing = layout.itemSpacing;
  node.paddingTop = layout.padding.top;
  node.paddingRight = layout.padding.right;
  node.paddingBottom = layout.padding.bottom;
  node.paddingLeft = layout.padding.left;
  node.primaryAxisAlignItems = layout.primaryAxisAlignItems;
  node.counterAxisAlignItems = layout.counterAxisAlignItems;
}

function applyStroke(node: SceneNode, params: Record<string, unknown>) {
  if (params.stroke) {
    (node as any).strokes = [{ type: "SOLID", color: params.stroke as RGB }];
    (node as any).strokeWeight = (params.strokeWeight as number) ?? 1;
    (node as any).strokeAlign = "INSIDE";
  }
  if (params.cornerRadius != null) (node as any).cornerRadius = params.cornerRadius;
}

function applyPaint(node: SceneNode, paint: Paint) {
  const converted = paintToFigma(paint);
  if (!converted) {
    throw Object.assign(new Error("IMAGE fills are not supported on write — use SOLID or GRADIENT"), {
      code: "UNSUPPORTED_FILL",
      suggestion: "For image fills, apply them manually in Figma or pass a SOLID/GRADIENT fill.",
    });
  }
  (node as any).fills = [converted];
}

const STYLE_FOR_WEIGHT: Record<number, string> = {
  100: "Thin",
  200: "Extra Light",
  300: "Light",
  400: "Regular",
  500: "Medium",
  600: "Semi Bold",
  700: "Bold",
  800: "Extra Bold",
  900: "Black",
};

async function createTextOp(params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const text = figma.createText();
  text.name = (params.name as string) ?? "Text";
  const family = params.fontFamily as string;
  const weight = (params.fontWeight as number) ?? 400;
  const style = STYLE_FOR_WEIGHT[weight] ?? String(weight);
  await figma.loadFontAsync({ family, style });
  text.fontName = { family, style };
  text.fontSize = params.fontSize as number;
  text.characters = params.characters as string;
  text.x = params.x as number;
  text.y = params.y as number;
  if (params.color) text.fills = [{ type: "SOLID", color: params.color as RGB }];
  text.textAlignHorizontal = (params.alignHorizontal ?? "LEFT") as TextNode["textAlignHorizontal"];
  if (params.layoutAlign) (text as any).layoutAlign = params.layoutAlign;
  if (params.layoutGrow != null) (text as any).layoutGrow = params.layoutGrow;
  if (params.lineHeight) {
    text.lineHeight =
      params.lineHeight === "AUTO" ? { unit: "AUTO" } : { unit: "PIXELS", value: params.lineHeight as number };
  }
  if (params.letterSpacing != null) text.letterSpacing = { unit: "PIXELS", value: params.letterSpacing as number };
  if (params.textCase) text.textCase = params.textCase as TextNode["textCase"];
  if (params.textDecoration) text.textDecoration = params.textDecoration as TextNode["textDecoration"];
  if (params.textAutoResize) text.textAutoResize = params.textAutoResize as TextNode["textAutoResize"];
  attach(text, params.parent as string | undefined);
  return { createdIds: [text.id] };
}

function autoLayoutPrior(node: any) {
  return {
    nodeId: node.id,
    mode: node.layoutMode,
    itemSpacing: node.itemSpacing,
    padding: {
      top: node.paddingTop,
      right: node.paddingRight,
      bottom: node.paddingBottom,
      left: node.paddingLeft,
    },
    primaryAxisAlignItems: node.primaryAxisAlignItems,
    counterAxisAlignItems: node.counterAxisAlignItems,
  };
}

// FR-201..207. Each op returns undo metadata ({ createdIds | cloneId | prior }).
export async function executeWrite(
  tool: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  switch (tool) {
    case "create_frame": {
      const frame = figma.createFrame();
      frame.name = (params.name as string) ?? "Frame";
      frame.x = params.x as number;
      frame.y = params.y as number;
      frame.resize(params.width as number, params.height as number);
      if (params.layout) applyLayout(frame, params.layout as AutoLayout);
      // Live-E2E finding (Task 15): assigning primaryAxisSizing /
      // counterAxisSizing throws "object is not extensible" on some Figma
      // desktop builds even when layoutMode is set. Guard the writes so a
      // sizing quirk never fails the whole op; the frame still renders with
      // layout-derived sizing.
      try {
        if (params.primaryAxisSizing) (frame as any).primaryAxisSizing = params.primaryAxisSizing;
        if (params.counterAxisSizing) (frame as any).counterAxisSizing = params.counterAxisSizing;
      } catch (err) {
        console.warn(`[write] sizing skipped for frame ${frame.id}: ${(err as Error).message}`);
      }
      applyStroke(frame, params);
      attach(frame, params.parent as string | undefined);
      return { createdIds: [frame.id] };
    }
    case "create_shape": {
      const type = params.type as string;
      const node =
        type === "RECTANGLE"
          ? figma.createRectangle()
          : type === "ELLIPSE"
            ? figma.createEllipse()
            : figma.createPolygon();
      node.name = (params.name as string) ?? type;
      node.x = params.x as number;
      node.y = params.y as number;
      node.resize(params.width as number, params.height as number);
      if (params.fill) applyPaint(node as SceneNode, params.fill as Paint);
      applyStroke(node as SceneNode, params);
      if (params.layoutAlign) (node as any).layoutAlign = params.layoutAlign;
      if (params.layoutGrow != null) (node as any).layoutGrow = params.layoutGrow;
      attach(node, params.parent as string | undefined);
      return { createdIds: [node.id] };
    }
    case "create_text":
      return createTextOp(params);
    case "apply_fill": {
      const node = requireNode(params.nodeId as string) as any;
      const prior = { nodeId: node.id, fill: node.fills[0] as unknown as Paint };
      applyPaint(node, params.fill as Paint);
      return { prior, nodeId: node.id };
    }
    case "set_auto_layout": {
      const node = requireNode(params.nodeId as string);
      if (node.type !== "FRAME" && node.type !== "COMPONENT" && node.type !== "INSTANCE") {
        throw Object.assign(new Error("Auto Layout requires a FRAME/COMPONENT/INSTANCE node"), {
          code: "BAD_NODE_TYPE",
        });
      }
      const frame = node as FrameNode;
      const prior = autoLayoutPrior(frame);
      frame.layoutMode = params.mode === "HORIZONTAL" ? "HORIZONTAL" : "VERTICAL";
      if (params.itemSpacing != null) frame.itemSpacing = params.itemSpacing as number;
      if (params.padding) {
        const p = params.padding as { top: number; right: number; bottom: number; left: number };
        frame.paddingTop = p.top;
        frame.paddingRight = p.right;
        frame.paddingBottom = p.bottom;
        frame.paddingLeft = p.left;
      }
      if (params.primaryAxisAlignItems) {
        frame.primaryAxisAlignItems = params.primaryAxisAlignItems as FrameNode["primaryAxisAlignItems"];
      }
      if (params.counterAxisAlignItems) {
        frame.counterAxisAlignItems = params.counterAxisAlignItems as FrameNode["counterAxisAlignItems"];
      }
      return { prior, nodeId: node.id };
    }
    case "duplicate_node": {
      const node = requireNode(params.nodeId as string) as any;
      const clone = node.duplicate();
      if (params.offset) {
        clone.x += (params.offset as { x: number }).x;
        clone.y += (params.offset as { x: number; y: number }).y;
      }
      return { cloneId: clone.id };
    }
    case "create_component_instance": {
      // Reuse a component (local or published-library) by key instead of rebuilding raw frames.
      const key = params.componentKey as string;
      let found: SceneNode | null = figma.root
        .findAllWithCriteria({ types: ["COMPONENT", "COMPONENT_SET"] })
        .find((n) => (n as ComponentNode).key === key) as SceneNode | null;
      if (!found) {
        try {
          found = await figma.importComponentByKeyAsync(key);
        } catch {
          try {
            found = await figma.importComponentSetByKeyAsync(key);
          } catch {
            found = null;
          }
        }
      }
      if (!found || (found.type !== "COMPONENT" && found.type !== "COMPONENT_SET")) {
        throw Object.assign(new Error(`Component not found for key: ${key}`), {
          code: "COMPONENT_NOT_FOUND",
          suggestion: "Call get_components for local keys, or pass a published-library component key.",
        });
      }
      const instance =
        found.type === "COMPONENT_SET"
          ? (found as ComponentSetNode).defaultVariant.createInstance()
          : (found as ComponentNode).createInstance();
      if (params.name) instance.name = params.name as string;
      const parent = params.parent ? ((requireNode(params.parent as string) as any) ?? figma.currentPage) : figma.currentPage;
      parent.appendChild(instance);
      if (typeof params.x === "number") instance.x = params.x;
      if (typeof params.y === "number") instance.y = params.y;
      if (params.overrides) {
        for (const [name, value] of Object.entries(params.overrides as Record<string, string>)) {
          const target = instance.findOne((c: any) => c.name === name) as TextNode | null;
          if (target && target.type === "TEXT") target.characters = value;
        }
      }
      return { createdIds: [instance.id] };
    }
    case "create_component": {
      // Author a reusable library component (figma.md: design system). Children nest via parent.
      const comp = figma.createComponent();
      comp.name = (params.name as string) ?? "Component";
      comp.x = params.x as number;
      comp.y = params.y as number;
      comp.resize(params.width as number, params.height as number);
      if (params.layout) applyLayout(comp as unknown as FrameNode, params.layout as AutoLayout);
      applyStroke(comp as unknown as SceneNode, params);
      attach(comp, params.parent as string | undefined);
      return { createdIds: [comp.id] };
    }
    case "set_variable": {
      const node = requireNode(params.nodeId as string) as any;
      const prop = params.property as string;
      const id = params.variableId as string;
      if (prop === "fill" || prop === "strokes") {
        const paintKey = prop === "fill" ? "fills" : "strokes";
        const paint = node[paintKey]?.[0];
        if (!paint) throw new Error(`Node has no ${prop} paint to bind`);
        const prior = paint.boundVariables?.color?.id ?? "";
        const bv = { ...(paint.boundVariables ?? {}) };
        if (id) bv.color = { type: "VARIABLE_ALIAS", id };
        else delete bv.color;
        node[paintKey] = [{ ...paint, boundVariables: bv }];
        return { prior: { nodeId: node.id, property: prop, variableId: prior }, nodeId: node.id };
      }
      try {
        node[`${prop}VariableId`] = id; // "" unbinds
      } catch (err) {
        throw Object.assign(new Error(`Cannot bind variable to ${prop}: ${(err as Error).message}`), {
          code: "BAD_VARIABLE_BINDING",
          suggestion: "The variable must be a color variable to bind to fill/strokes.",
        });
      }
      return { prior: { nodeId: node.id, property: prop, variableId: "" }, nodeId: node.id };
    }
    case "apply_style": {
      const node = requireNode(params.nodeId as string) as any;
      const kind = params.kind as "text" | "effect" | "grid";
      const prior = node[`${kind}StyleId`] ?? "";
      try {
        node[`${kind}StyleId`] = params.styleId as string; // "" clears
      } catch (err) {
        throw Object.assign(new Error(`Cannot apply ${kind} style: ${(err as Error).message}`), {
          code: "BAD_STYLE",
        });
      }
      return { prior: { nodeId: node.id, kind, styleId: prior }, nodeId: node.id };
    }
    case "set_constraints": {
      const node = requireNode(params.nodeId as string) as any;
      const prior = {
        nodeId: node.id,
        layoutAlign: node.layoutAlign,
        layoutGrow: node.layoutGrow,
        primaryAxisSizing: node.primaryAxisSizing,
        counterAxisSizing: node.counterAxisSizing,
      };
      if (params.layoutAlign) node.layoutAlign = params.layoutAlign;
      if (params.layoutGrow != null) node.layoutGrow = params.layoutGrow;
      if (params.primaryAxisSizing) node.primaryAxisSizing = params.primaryAxisSizing;
      if (params.counterAxisSizing) node.counterAxisSizing = params.counterAxisSizing;
      return { prior, nodeId: node.id };
    }
    case "set_effect": {
      const node = requireNode(params.nodeId as string) as any;
      const prior = { nodeId: node.id, effects: node.effects ?? [] };
      node.effects = params.effects as any[];
      return { prior, nodeId: node.id };
    }
    case "delete_node": {
      const node = requireNode(params.nodeId as string);
      node.remove();
      return { nodeId: params.nodeId };
    }
    default:
      throw Object.assign(new Error(`Unknown write op: ${tool}`), { code: "UNKNOWN_OP" });
  }
}