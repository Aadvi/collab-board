import * as Y from "yjs";
import { nanoid } from "nanoid";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import type { Point } from "../engine/math/geometry";
import { shapeDefaults, type BoardObject, type NewObject, type ShapeType } from "./types";

/** Origin of edits made by this user. The UndoManager tracks only this origin. */
export const LOCAL_ORIGIN = Symbol("local");
/** Origin of the starter shapes. Not tracked, so undo never deletes them. */
export const SEED_ORIGIN = Symbol("seed");

export type ObjectsMap = Y.Map<Y.Map<unknown>>;
export type Bounds = Pick<BoardObject, "x" | "y" | "w" | "h">;

const SHAPE_TYPES: readonly ShapeType[] = ["rect", "ellipse", "line", "arrow", "sticky", "text"];

/**
 * The shared document and everything that edits it. No network here,
 * so tests can run several models against each other in memory.
 */
export class BoardModel {
  readonly objects: ObjectsMap;
  readonly undoManager: Y.UndoManager;

  constructor(readonly doc: Y.Doc) {
    this.objects = doc.getMap<Y.Map<unknown>>("objects");
    this.undoManager = new Y.UndoManager(this.objects, {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
      // Each edit is its own undo step; gestures group themselves (see beginEdit).
      captureTimeout: 0,
    });
  }

  destroy() {
    this.undoManager.destroy();
  }

  /** All objects in paint order (bottom first). Every client computes the same order. */
  readObjects(): BoardObject[] {
    const out: BoardObject[] = [];
    this.objects.forEach((fields, id) => {
      const obj = readObject(id, fields);
      if (obj) out.push(obj);
    });
    return out.sort(comparePaintOrder);
  }

  readObject(id: string): BoardObject | null {
    const fields = this.objects.get(id);
    return fields ? readObject(id, fields) : null;
  }

  /**
   * Starts a gesture: every write until `endEdit` becomes one undo step,
   * so undoing a drag moves the shape back in one go rather than frame by frame.
   */
  beginEdit() {
    this.undoManager.stopCapturing();
    this.undoManager.captureTimeout = Number.POSITIVE_INFINITY;
  }

  endEdit() {
    this.undoManager.captureTimeout = 0;
    this.undoManager.stopCapturing();
  }

  /** Adds an object on top of everything else and returns its id. */
  create(fields: NewObject): string {
    const id = nanoid(12);
    const z = generateKeyBetween(maxKey(this.readObjects()), null);
    this.doc.transact(() => this.objects.set(id, toYMap({ ...fields, z })), LOCAL_ORIGIN);
    return id;
  }

  /** Writes only x and y, so a concurrent change to another field of the same object survives. */
  moveTo(positions: ReadonlyMap<string, Point>) {
    this.doc.transact(() => {
      for (const [id, p] of positions) {
        const fields = this.objects.get(id);
        if (!fields) continue; // deleted by someone else mid-drag
        fields.set("x", Math.round(p.x));
        fields.set("y", Math.round(p.y));
      }
    }, LOCAL_ORIGIN);
  }

  /** Writes geometry only; fill, text and stacking order are untouched. */
  setBounds(id: string, b: Bounds) {
    const fields = this.objects.get(id);
    if (!fields) return;
    this.doc.transact(() => {
      fields.set("x", Math.round(b.x));
      fields.set("y", Math.round(b.y));
      fields.set("w", Math.round(b.w));
      fields.set("h", Math.round(b.h));
    }, LOCAL_ORIGIN);
  }

  /** Replaces the whole text of a sticky or text object (last write wins). */
  setText(id: string, text: string, height?: number) {
    const fields = this.objects.get(id);
    if (!fields) return;
    this.doc.transact(() => {
      fields.set("text", text);
      if (height !== undefined) fields.set("h", Math.round(height));
    }, LOCAL_ORIGIN);
  }

  delete(ids: readonly string[]) {
    this.doc.transact(() => {
      for (const id of ids) this.objects.delete(id);
    }, LOCAL_ORIGIN);
  }

  /** Copies the objects above everything else, offset by `offset`. Returns the new ids in order. */
  duplicate(ids: readonly string[], offset: Point): string[] {
    const originals = this.orderedExisting(ids)
      .map((id) => this.readObject(id))
      .filter((o): o is BoardObject => o !== null);
    if (originals.length === 0) return [];
    const keys = generateNKeysBetween(maxKey(this.readObjects()), null, originals.length);
    const newIds = originals.map(() => nanoid(12));
    this.doc.transact(() => {
      originals.forEach((o, i) => {
        const { id, ...rest } = o; // the copy gets a new id
        this.objects.set(
          newIds[i] ?? nanoid(12),
          toYMap({ ...rest, x: o.x + offset.x, y: o.y + offset.y, z: keys[i] ?? rest.z }),
        );
      });
    }, LOCAL_ORIGIN);
    return newIds;
  }

  /** Moves the objects above everything else, keeping their order relative to each other. */
  bringToFront(ids: readonly string[]) {
    const ordered = this.orderedExisting(ids);
    if (ordered.length === 0) return;
    const keys = generateNKeysBetween(maxKey(this.readObjects()), null, ordered.length);
    this.writeKeys(ordered, keys);
  }

  /** Moves the objects below everything else, keeping their order relative to each other. */
  sendToBack(ids: readonly string[]) {
    const ordered = this.orderedExisting(ids);
    if (ordered.length === 0) return;
    const keys = generateNKeysBetween(null, minKey(this.readObjects()), ordered.length);
    this.writeKeys(ordered, keys);
  }

  undo() {
    this.undoManager.undo();
  }

  redo() {
    this.undoManager.redo();
  }

  /** Adds the starter shapes to an empty board. Fixed ids so two tabs seeding at once converge. */
  seedIfEmpty() {
    if (this.objects.size > 0) return;
    const keys = generateNKeysBetween(null, null, SEED.length);
    this.doc.transact(() => {
      SEED.forEach(({ id, ...rest }, i) => {
        this.objects.set(id, toYMap({ ...rest, z: keys[i] ?? "a0" }));
      });
    }, SEED_ORIGIN);
  }

  private orderedExisting(ids: readonly string[]): string[] {
    const wanted = new Set(ids);
    return this.readObjects()
      .filter((o) => wanted.has(o.id))
      .map((o) => o.id);
  }

  private writeKeys(ids: readonly string[], keys: readonly string[]) {
    this.doc.transact(() => {
      ids.forEach((id, i) => this.objects.get(id)?.set("z", keys[i]));
    }, LOCAL_ORIGIN);
  }
}

const SEED: (NewObject & { id: string })[] = [
  {
    id: "seed-a",
    type: "sticky",
    x: 140,
    y: 150,
    w: 220,
    h: 150,
    ...shapeDefaults.sticky,
    fill: "#FFD966",
    text: "Double-click to edit me",
  },
  {
    id: "seed-b",
    type: "rect",
    x: 440,
    y: 230,
    w: 170,
    h: 170,
    ...shapeDefaults.rect,
    fill: "#8FD3C8",
    text: "",
  },
];

/** Each field is its own key, so concurrent edits to different fields of one object merge. */
function toYMap(fields: Omit<BoardObject, "id">): Y.Map<unknown> {
  const map = new Y.Map<unknown>();
  for (const [key, value] of Object.entries(fields)) map.set(key, value);
  return map;
}

/** Paint order: by z, then by id so ties from concurrent edits sort the same everywhere. */
export function comparePaintOrder(a: BoardObject, b: BoardObject): number {
  if (a.z !== b.z) return a.z < b.z ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function maxKey(objects: readonly BoardObject[]): string | null {
  for (let i = objects.length - 1; i >= 0; i--) {
    const z = objects[i]?.z;
    if (z && isValidKey(z)) return z;
  }
  return null;
}

function minKey(objects: readonly BoardObject[]): string | null {
  for (const o of objects) if (o.z && isValidKey(o.z)) return o.z;
  return null;
}

function isValidKey(key: string): boolean {
  try {
    generateKeyBetween(key, null);
    return true;
  } catch {
    return false;
  }
}

function readObject(id: string, fields: Y.Map<unknown>): BoardObject | null {
  const x = fields.get("x");
  const y = fields.get("y");
  const w = fields.get("w");
  const h = fields.get("h");
  if (typeof x !== "number" || typeof y !== "number" || typeof w !== "number" || typeof h !== "number") {
    return null;
  }
  const rawType = fields.get("type");
  // Objects from before shape types existed were rectangles.
  const type = SHAPE_TYPES.includes(rawType as ShapeType) ? (rawType as ShapeType) : "rect";
  const str = (key: string, fallback: string) => {
    const v = fields.get(key);
    return typeof v === "string" ? v : fallback;
  };
  return {
    id,
    type,
    x,
    y,
    w,
    h,
    // Objects from before z-order existed sort first (empty key).
    z: str("z", ""),
    fill: str("fill", shapeDefaults[type].fill),
    stroke: str("stroke", shapeDefaults[type].stroke),
    text: str("text", ""),
  };
}
