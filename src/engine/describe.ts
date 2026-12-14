import type { BoardObject, ShapeType } from "../doc/types";

/** Words for screen readers and announcements. */
export const SHAPE_NAMES: Record<ShapeType, string> = {
  rect: "Rectangle",
  ellipse: "Ellipse",
  sticky: "Sticky note",
  text: "Text",
  line: "Line",
  arrow: "Arrow",
};

const MAX_QUOTE = 60;

/** e.g. `Sticky note: "Ship the beta"` or `Rectangle`. */
export function describeShape(obj: Pick<BoardObject, "type" | "text">): string {
  const name = SHAPE_NAMES[obj.type];
  const text = obj.text.replace(/\s+/g, " ").trim();
  if (!text) return name;
  const quote = text.length > MAX_QUOTE ? `${text.slice(0, MAX_QUOTE - 1)}…` : text;
  return `${name}: "${quote}"`;
}

/** e.g. "Rectangle deleted" for one shape, "3 shapes deleted" for several. */
export function describeMany(objects: readonly Pick<BoardObject, "type">[], verb: string): string {
  if (objects.length === 1) return `${SHAPE_NAMES[objects[0]!.type]} ${verb}`;
  return `${objects.length} shapes ${verb}`;
}

/** Height of a "row" when reading the board top to bottom, left to right. */
const ROW = 40;

/**
 * The order keyboard focus moves through shapes: rows from top to bottom, and
 * left to right within a row, like reading a page. Lines count from their
 * top-left end. Ties fall back to id so the order is stable.
 */
export function readingOrder<T extends Pick<BoardObject, "id" | "x" | "y" | "w" | "h">>(objects: readonly T[]): T[] {
  const key = (o: T) => ({ row: Math.floor(Math.min(o.y, o.y + o.h) / ROW), x: Math.min(o.x, o.x + o.w) });
  return [...objects].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    return ka.row - kb.row || ka.x - kb.x || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
}
