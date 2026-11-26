export type Point = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };

export function containsPoint(box: Box, point: Point): boolean {
  return (
    point.x >= box.x &&
    point.x <= box.x + box.w &&
    point.y >= box.y &&
    point.y <= box.y + box.h
  );
}

/** Items are in paint order, so the last match is the one drawn on top. */
export function hitTestTopmost<T extends Box>(items: readonly T[], point: Point): T | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items.at(i);
    if (item && containsPoint(item, point)) return item;
  }
  return undefined;
}
