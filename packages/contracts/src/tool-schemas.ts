import { z } from "zod";

export const rgbSchema = z.object({
  r: z.number().min(0).max(1),
  g: z.number().min(0).max(1),
  b: z.number().min(0).max(1),
});
export const rgbaSchema = rgbSchema.extend({ a: z.number().min(0).max(1) });

export const paintSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("SOLID"), color: rgbSchema, opacity: z.number().min(0).max(1).optional() }),
  z.object({
    type: z.enum(["GRADIENT_LINEAR", "GRADIENT_RADIAL", "GRADIENT_ANGLE"]),
    stops: z.array(z.object({ pos: z.number().min(0).max(1), color: rgbaSchema })).min(1),
  }),
  z.object({ type: z.literal("IMAGE"), imageUrl: z.string().optional() }),
]);

export const autoLayoutSchema = z.object({
  mode: z.enum(["HORIZONTAL", "VERTICAL", "NONE"]),
  itemSpacing: z.number().nonnegative(),
  padding: z.object({ top: z.number(), right: z.number(), bottom: z.number(), left: z.number() }),
  primaryAxisAlignItems: z.enum(["MIN", "CENTER", "MAX", "SPACE_BETWEEN"]),
  counterAxisAlignItems: z.enum(["MIN", "CENTER", "MAX", "BASELINE"]),
});

// Base write-op params WITHOUT the consent flag, reused by batch_run ops.
const createFrameBase = z.object({
  name: z.string().default("Frame"),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  layout: autoLayoutSchema.optional(),
  parent: z.string().optional(),
  primaryAxisSizing: z.enum(["FIXED", "AUTO"]).optional(),
  counterAxisSizing: z.enum(["FIXED", "AUTO"]).optional(),
  stroke: rgbSchema.optional(),
  strokeWeight: z.number().positive().optional(),
  cornerRadius: z.number().nonnegative().optional(),
});
const createShapeBase = z.object({
  name: z.string().optional(),
  type: z.enum(["RECTANGLE", "ELLIPSE", "POLYGON"]),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  fill: paintSchema.optional(),
  stroke: rgbSchema.optional(),
  strokeWeight: z.number().positive().optional(),
  cornerRadius: z.number().nonnegative().optional(),
  parent: z.string().optional(),
  layoutAlign: z.enum(["MIN", "STRETCH", "FILL", "INHERIT"]).optional(),
  layoutGrow: z.union([z.literal(0), z.literal(1)]).optional(),
});
const createTextBase = z.object({
  name: z.string().optional(),
  characters: z.string(),
  x: z.number(),
  y: z.number(),
  fontFamily: z.string().default("Inter"),
  fontSize: z.number().positive().default(16),
  fontWeight: z.number().int().min(100).max(900).default(400),
  color: rgbSchema.optional(),
  alignHorizontal: z.enum(["LEFT", "CENTER", "RIGHT", "JUSTIFIED"]).default("LEFT"),
  parent: z.string().optional(),
  layoutAlign: z.enum(["MIN", "STRETCH", "FILL", "INHERIT"]).optional(),
  layoutGrow: z.union([z.literal(0), z.literal(1)]).optional(),
  lineHeight: z.union([z.number().positive(), z.literal("AUTO")]).optional(),
  letterSpacing: z.number().optional(),
  textCase: z.enum(["ORIGINAL", "UPPER", "LOWER", "TITLE"]).optional(),
  textDecoration: z.enum(["NONE", "UNDERLINE", "STRIKETHROUGH"]).optional(),
  textAutoResize: z.enum(["NONE", "HEIGHT", "WIDTH_AND_HEIGHT"]).optional(),
});
const applyFillBase = z.object({ nodeId: z.string(), fill: paintSchema });
const setAutoLayoutBase = z.object({
  nodeId: z.string(),
  mode: z.enum(["HORIZONTAL", "VERTICAL"]),
  itemSpacing: z.number().nonnegative().optional(),
  padding: z
    .object({ top: z.number(), right: z.number(), bottom: z.number(), left: z.number() })
    .optional(),
  primaryAxisAlignItems: z.enum(["MIN", "CENTER", "MAX", "SPACE_BETWEEN"]).optional(),
  counterAxisAlignItems: z.enum(["MIN", "CENTER", "MAX", "BASELINE"]).optional(),
});
const duplicateNodeBase = z.object({
  nodeId: z.string(),
  offset: z.object({ x: z.number(), y: z.number() }).optional(),
});
const deleteNodeBase = z.object({ nodeId: z.string() });
const createComponentInstanceBase = z.object({
  componentKey: z.string().min(1),
  name: z.string().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  parent: z.string().optional(),
  overrides: z.record(z.string(), z.string()).optional(),
});
const setVariableBase = z.object({
  nodeId: z.string(),
  property: z.enum(["fill", "strokes", "cornerRadius", "opacity"]),
  variableId: z.string(),
});
const applyStyleBase = z.object({
  nodeId: z.string(),
  kind: z.enum(["text", "effect", "grid"]),
  styleId: z.string(),
});
const setConstraintsBase = z.object({
  nodeId: z.string(),
  layoutAlign: z.enum(["MIN", "STRETCH", "FILL", "INHERIT"]).optional(),
  layoutGrow: z.union([z.literal(0), z.literal(1)]).optional(),
  primaryAxisSizing: z.enum(["FIXED", "AUTO"]).optional(),
  counterAxisSizing: z.enum(["FIXED", "AUTO"]).optional(),
});
const setEffectBase = z.object({
  nodeId: z.string(),
  effects: z.array(z.record(z.string(), z.unknown())),
});

export const WRITE_TOOL_NAMES = [
  "create_frame",
  "create_shape",
  "create_text",
  "apply_fill",
  "set_auto_layout",
  "duplicate_node",
  "delete_node",
  "create_component_instance",
  "create_component",
  "set_variable",
  "apply_style",
  "set_constraints",
  "set_effect",
] as const;
export type WriteToolName = (typeof WRITE_TOOL_NAMES)[number];

export const WRITE_OP_PARAMS: Record<WriteToolName, z.ZodType> = {
  create_frame: createFrameBase,
  create_shape: createShapeBase,
  create_text: createTextBase,
  apply_fill: applyFillBase,
  set_auto_layout: setAutoLayoutBase,
  duplicate_node: duplicateNodeBase,
  delete_node: deleteNodeBase,
  create_component_instance: createComponentInstanceBase,
  create_component: createFrameBase,
  set_variable: setVariableBase,
  apply_style: applyStyleBase,
  set_constraints: setConstraintsBase,
  set_effect: setEffectBase,
};

const batchOpSchema = z.object({ tool: z.enum(WRITE_TOOL_NAMES), params: z.unknown() });

export const TOOL_PARAMS: Record<string, z.ZodTypeAny> = {
  get_selection: z.object({
    nodeId: z.string().optional(),
    maxDepth: z.number().int().min(1).max(500).optional(),
  }),
  get_design_context: z.object({
    nodeId: z.string(),
    maxDepth: z.number().int().min(1).max(500).optional(),
  }),
  get_metadata: z.object({ nodeId: z.string().optional() }),
  get_screenshot: z.object({
    nodeId: z.string(),
    format: z.enum(["png", "jpg", "svg"]).default("png"),
    scale: z.number().min(0.01).max(4).optional(),
  }),
  get_variables: z.object({}),
  get_styles: z.object({}),
  get_components: z.object({}),
  get_page_children: z.object({}),
  create_frame: createFrameBase.extend({ confirm: z.boolean() }),
  create_shape: createShapeBase.extend({ confirm: z.boolean() }),
  create_text: createTextBase.extend({ confirm: z.boolean() }),
  apply_fill: applyFillBase.extend({ confirm: z.boolean() }),
  set_auto_layout: setAutoLayoutBase.extend({ confirm: z.boolean() }),
  duplicate_node: duplicateNodeBase.extend({ confirm: z.boolean() }),
  delete_node: deleteNodeBase.extend({ confirm: z.boolean() }),
  create_component_instance: createComponentInstanceBase.extend({ confirm: z.boolean() }),
  create_component: createFrameBase.extend({ confirm: z.boolean() }),
  set_variable: setVariableBase.extend({ confirm: z.boolean() }),
  apply_style: applyStyleBase.extend({ confirm: z.boolean() }),
  set_constraints: setConstraintsBase.extend({ confirm: z.boolean() }),
  set_effect: setEffectBase.extend({ confirm: z.boolean() }),
  batch_run: z.object({ ops: z.array(batchOpSchema).min(1).max(500), confirm: z.boolean() }),
  to_react: z.object({ nodeId: z.string(), includeStyles: z.boolean().default(true) }),
  to_vue: z.object({ nodeId: z.string() }),
  to_html: z.object({ nodeId: z.string() }),
  undo: z.object({ count: z.number().int().min(1).max(100).default(1) }),
  ping: z.object({}),
};

export const TOOL_DESCRIPTIONS: Record<string, string> = {
  get_selection: "Return the current Figma selection (or a node by id) as a normalized DesignContext tree.",
  get_design_context: "Return deep hierarchical context for a node subtree.",
  get_metadata: "Lightweight node tree: ids, types, names, bounds.",
  get_screenshot: "Export a node as a raster/SVG image (base64).",
  get_variables: "List local Figma variables, collections, and mode values.",
  get_styles: "List local text/effect/grid styles.",
  get_components: "List local components and component sets with their importable keys.",
  get_page_children: "List top-level nodes on the current page: id/name/type/bounds.",
  create_frame: "Create a frame at a position/size, optionally with Auto Layout.",
  create_shape: "Create a rectangle, ellipse, or polygon.",
  create_text: "Create a text node with font properties.",
  apply_fill: "Apply a solid/gradient/image fill to an existing node.",
  set_auto_layout: "Configure Auto Layout on an existing node.",
  duplicate_node: "Duplicate a node preserving properties and children.",
  delete_node: "Delete a node by id.",
  create_component_instance:
    "Insert an instance of an existing component/set by key (from get_components) — reuse the design system instead of rebuilding raw frames.",
  create_component:
    "Create a ComponentNode (the reusable design-system library) with optional Auto Layout and parent. Children attach to it via parent on create_frame/create_shape/create_text.",

  set_variable:
    "Bind a variable to a node property (fill/strokes/cornerRadius/opacity) by its figmaVariableId from get_variables. Pass empty string to unbind.",
  apply_style: "Apply a text/effect/grid style by styleId from get_styles. Pass empty string to clear.",
  set_constraints:
    "Set layout constraints on an existing node: layoutAlign/layoutGrow (children in auto-layout) and primaryAxisSizing/counterAxisSizing (frames).",
  set_effect:
    "Set arbitrary effect array on a node (e.g. DROP_SHADOW, BACKGROUND_BLUR). Pass [] to clear.",
  batch_run: "Run many write ops in a single consented batch.",
  to_react: "Generate React JSX with Tailwind classes from a node.",
  to_vue: "Generate a Vue 3 Composition API SFC from a node.",
  to_html: "Generate semantic HTML/CSS from a node.",
  undo: "Revert the last executed write op(s).",
  ping: "Health check; returns bridge latency.",
};

export function isWriteTool(name: string): boolean {
  return (WRITE_TOOL_NAMES as readonly string[]).includes(name);
}

export function parseParams(tool: string, raw: unknown): unknown {
  const schema = TOOL_PARAMS[tool];
  if (!schema) throw new Error(`Unknown tool: ${tool}`);
  return schema.parse(raw);
}

export function validateBatchOp(raw: unknown): { tool: WriteToolName; params: unknown } {
  const op = batchOpSchema.parse(raw);
  return { tool: op.tool, params: WRITE_OP_PARAMS[op.tool].parse(op.params) };
}
