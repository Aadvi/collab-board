export type ShapeType = "rect" | "ellipse" | "line" | "arrow" | "sticky" | "text";

/**
 * One object on the board, as read from the shared document.
 *
 * Boxes (rect, ellipse, sticky, text) use x/y as the top-left corner and w/h as a
 * positive size. Lines and arrows use x/y as the start point and w/h as the vector
 * to the end point (either can be negative). Either way, moving an object only
 * writes x and y.
 */
export type BoardObject = {
  id: string;
  type: ShapeType;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Fractional index; objects paint in ascending order. */
  z: string;
  fill: string;
  stroke: string;
  text: string;
};

/** Fields a new object needs; the model fills in id and z. */
export type NewObject = Omit<BoardObject, "id" | "z">;

export type Tool = "select" | ShapeType;

/** Shapes allowed on one board. The app stops here and the server trims anything past it. */
export const MAX_SHAPES = 10_000;

export function isLinear(type: ShapeType): boolean {
  return type === "line" || type === "arrow";
}

export function hasText(type: ShapeType): boolean {
  return type === "sticky" || type === "text";
}

/** Default look for each new shape. */
export const shapeDefaults: Record<ShapeType, Pick<BoardObject, "fill" | "stroke">> = {
  rect: { fill: "#CFE0FF", stroke: "rgba(27, 34, 48, 0.22)" },
  ellipse: { fill: "#F9D2E4", stroke: "rgba(27, 34, 48, 0.22)" },
  sticky: { fill: "#FFE88C", stroke: "rgba(27, 34, 48, 0.12)" },
  text: { fill: "transparent", stroke: "transparent" },
  line: { fill: "transparent", stroke: "#1B2230" },
  arrow: { fill: "transparent", stroke: "#1B2230" },
};
