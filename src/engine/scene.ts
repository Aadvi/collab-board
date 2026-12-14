import RBush from "rbush";
import type * as Y from "yjs";
import type { BoardModel } from "../doc/model";
import { comparePaintOrder } from "../doc/model";
import type { BoardObject } from "../doc/types";
import type { Box, Point } from "./math/geometry";
import { boundsOf, hitTest } from "./math/shapes";

type Entry = { minX: number; minY: number; maxX: number; maxY: number; id: string };

/**
 * A read cache of the board, kept in step with the document.
 *
 * Reading every shape out of Yjs and sorting it on every frame costs O(n log n)
 * even when only a few shapes are on screen. This keeps each shape as a plain
 * object, updates only the shapes a change touched, and indexes their bounds in
 * an R-tree so "what's in view" and "what's under the pointer" cost about
 * O(log n + k).
 */
export class SceneIndex {
  private readonly objects = new Map<string, BoardObject>();
  private readonly entries = new Map<string, Entry>();
  private readonly tree = new RBush<Entry>();
  /** Every object in paint order; rebuilt lazily after an add, delete or z change. */
  private ordered: BoardObject[] | null = null;
  /** Paint position of each id, so a query's results sort by number, not string. */
  private rank = new Map<string, number>();
  private readonly listeners = new Set<(changed: ReadonlySet<string>) => void>();

  constructor(private readonly model: BoardModel) {
    model.objects.forEach((_fields, id) => this.refresh(id));
    model.objects.observeDeep(this.onChange);
  }

  destroy() {
    this.model.objects.unobserveDeep(this.onChange);
    this.listeners.clear();
  }

  /** Called after each document change with the ids of the shapes it touched. */
  subscribe(listener: (changed: ReadonlySet<string>) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get size(): number {
    return this.objects.size;
  }

  get(id: string): BoardObject | null {
    return this.objects.get(id) ?? null;
  }

  has(id: string): boolean {
    return this.objects.has(id);
  }

  /** All objects in paint order (bottom first). The array is shared: don't mutate it. */
  all(): readonly BoardObject[] {
    if (!this.ordered) {
      this.ordered = [...this.objects.values()].sort(comparePaintOrder);
      this.rank = new Map(this.ordered.map((o, i) => [o.id, i]));
    }
    return this.ordered;
  }

  /** Objects whose bounds overlap `box`, in paint order. */
  query(box: Box): BoardObject[] {
    this.all(); // make sure ranks are current
    const hits = this.tree.search({ minX: box.x, minY: box.y, maxX: box.x + box.w, maxY: box.y + box.h });
    if (hits.length > this.objects.size / 4) {
      // Most of the board is in view (zoomed out): walking the ordered list is
      // cheaper than sorting the hits.
      const ids = new Set(hits.map((e) => e.id));
      return this.all().filter((o) => ids.has(o.id));
    }
    const out: BoardObject[] = [];
    for (const entry of hits) {
      const obj = this.objects.get(entry.id);
      if (obj) out.push(obj);
    }
    return out.sort((a, b) => (this.rank.get(a.id) ?? 0) - (this.rank.get(b.id) ?? 0));
  }

  /** The topmost object under a point, within `tolerance` world units. */
  hitTopmost(p: Point, tolerance: number): BoardObject | null {
    const candidates = this.query({ x: p.x - tolerance, y: p.y - tolerance, w: tolerance * 2, h: tolerance * 2 });
    for (let i = candidates.length - 1; i >= 0; i--) {
      const obj = candidates[i]!;
      if (hitTest(obj, p, tolerance)) return obj;
    }
    return null;
  }

  private onChange = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
    const changed = new Set<string>();
    for (const event of events) {
      if (event.path.length === 0) {
        // Shapes added to or removed from the board.
        for (const key of event.changes.keys.keys()) changed.add(key);
      } else {
        // A field inside one shape; path[0] is its id.
        const id = event.path[0];
        if (typeof id === "string") changed.add(id);
      }
    }
    for (const id of changed) this.refresh(id);
    for (const listener of this.listeners) listener(changed);
  };

  private refresh(id: string) {
    const previous = this.objects.get(id);
    const next = this.model.readObject(id);
    const old = this.entries.get(id);
    if (old) {
      this.tree.remove(old);
      this.entries.delete(id);
    }
    if (!next) {
      if (previous) {
        this.objects.delete(id);
        this.ordered = null;
      }
      return;
    }
    this.objects.set(id, next);
    const b = boundsOf(next);
    const entry: Entry = { minX: b.x, minY: b.y, maxX: b.x + b.w, maxY: b.y + b.h, id };
    this.entries.set(id, entry);
    this.tree.insert(entry);
    if (!previous || previous.z !== next.z) {
      this.ordered = null;
    } else if (this.ordered) {
      // Same paint position: swap the fresh object into the cached order.
      const index = this.rank.get(id);
      if (index !== undefined) this.ordered[index] = next;
    }
  }
}
