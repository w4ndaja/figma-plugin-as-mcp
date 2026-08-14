export type RGB = { r: number; g: number; b: number };
export type RGBA = RGB & { a: number };

export type Paint =
  | { type: "SOLID"; color: RGB; opacity?: number }
  | { type: "GRADIENT_LINEAR" | "GRADIENT_RADIAL" | "GRADIENT_ANGLE"; stops: { pos: number; color: RGBA }[] }
  | { type: "IMAGE"; imageUrl?: string };

export type Effect =
  | { type: "DROP_SHADOW"; color: RGBA; offset: { x: number; y: number }; radius: number }
  | { type: "INNER_SHADOW"; color: RGBA; offset: { x: number; y: number }; radius: number }
  | { type: "LAYER_BLUR"; radius: number };

export type AutoLayout = {
  mode: "HORIZONTAL" | "VERTICAL" | "NONE";
  itemSpacing: number;
  padding: { top: number; right: number; bottom: number; left: number };
  primaryAxisAlignItems: "MIN" | "CENTER" | "MAX" | "SPACE_BETWEEN";
  counterAxisAlignItems: "MIN" | "CENTER" | "MAX" | "BASELINE";
};

export type TextProps = {
  characters: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  alignHorizontal: "LEFT" | "CENTER" | "RIGHT" | "JUSTIFIED";
  alignVertical: "TOP" | "CENTER" | "BOTTOM";
};

export type DesignContext = {
  id: string;
  name: string;
  type: string;
  bounds: { x: number; y: number; width: number; height: number };
  fills: Paint[];
  strokes: Paint[];
  effects: Effect[];
  text: TextProps | null;
  layout: AutoLayout | null;
  variableBindings: Record<string, string>;
  children: DesignContext[];
};

export type VariableMapping = {
  figmaVariableId: string;
  name: string;
  value: string | number;
  cssVar: string;
};

export const MAX_DEPTH = 200;
export const TRUNCATED = "__TRUNCATED__";
