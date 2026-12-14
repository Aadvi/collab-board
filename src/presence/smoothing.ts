import type { Point } from "../engine/math/geometry";

/**
 * Smooths remote cursors between network updates (which arrive ~30 times a second)
 * so they glide instead of jumping. Each frame moves the drawn position a share of
 * the way to the latest target; the share depends on elapsed time, so motion looks
 * the same at any frame rate.
 */
export class CursorSmoother {
  private readonly cursors = new Map<number, { at: Point; target: Point }>();

  /**
   * @param halfLife ms for the cursor to cover half the remaining distance;
   *   0 turns smoothing off (cursors jump), for people who prefer reduced motion.
   * @param snapDistance jumps longer than this (world units) are not animated.
   */
  constructor(
    private readonly halfLife = 40,
    private readonly snapDistance = 2000,
  ) {}

  /** Records the latest known position. A cursor seen for the first time appears in place. */
  setTarget(id: number, target: Point) {
    const cursor = this.cursors.get(id);
    if (!cursor || this.halfLife <= 0 || Math.hypot(target.x - cursor.at.x, target.y - cursor.at.y) > this.snapDistance) {
      this.cursors.set(id, { at: { ...target }, target: { ...target } });
      return;
    }
    cursor.target = { ...target };
  }

  remove(id: number) {
    this.cursors.delete(id);
  }

  /** Keeps only the given ids, forgetting cursors that left. */
  retain(ids: ReadonlySet<number>) {
    for (const id of this.cursors.keys()) if (!ids.has(id)) this.cursors.delete(id);
  }

  /** Advances every cursor by `dt` ms. Returns true while any cursor is still moving. */
  step(dt: number): boolean {
    if (this.halfLife <= 0) return false;
    const keep = Math.pow(0.5, Math.max(0, dt) / this.halfLife);
    let moving = false;
    for (const cursor of this.cursors.values()) {
      const dx = cursor.target.x - cursor.at.x;
      const dy = cursor.target.y - cursor.at.y;
      if (Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05) {
        cursor.at = { ...cursor.target };
        continue;
      }
      cursor.at = { x: cursor.target.x - dx * keep, y: cursor.target.y - dy * keep };
      moving = true;
    }
    return moving;
  }

  position(id: number): Point | undefined {
    const cursor = this.cursors.get(id);
    return cursor ? { ...cursor.at } : undefined;
  }
}
