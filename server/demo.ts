import { generateNKeysBetween } from "fractional-indexing";
import * as Y from "yjs";
import { shapeDefaults, type BoardObject, type ShapeType } from "../src/doc/types";

/** The public demo board, linked from the README: /b/demo-board */
export const DEMO_BOARD_ID = "demo-board";

type Shape = Omit<BoardObject, "z">;

function shape(id: string, type: ShapeType, x: number, y: number, w: number, h: number, text = ""): Shape {
  return { id, type, x, y, w, h, text, ...shapeDefaults[type] };
}

/** One line of text: lineHeight 22 plus 4 px padding above and below. */
const LINE = 30;

/** What the demo board starts with: a welcome, things to try, and a tiny flowchart. */
export function demoShapes(): Shape[] {
  return [
    shape("demo-title", "text", 120, 96, 560, LINE, "Welcome to Collab Board"),
    shape("demo-intro", "text", 120, 128, 760, LINE, "A shared demo board: anyone with the link can edit. It resets an hour after everyone leaves."),

    shape("demo-try-1", "sticky", 120, 190, 220, 150, "Open this page in a second tab or browser and watch your cursor appear there."),
    shape("demo-try-2", "sticky", 370, 190, 220, 150, "Drag me around. Double-click to edit this text."),
    shape("demo-try-3", "sticky", 620, 190, 220, 150, "Press ? for every shortcut. Tab moves between shapes with the keyboard."),
    shape("demo-try-4", "sticky", 870, 190, 220, 150, "Go offline (DevTools, Network, Offline), keep editing, then come back online."),

    shape("demo-idea", "rect", 120, 400, 170, 90),
    shape("demo-idea-label", "text", 175, 430, 80, LINE, "Idea"),
    shape("demo-arrow-1", "arrow", 300, 445, 90, 0),
    shape("demo-sketch", "ellipse", 400, 400, 170, 90),
    shape("demo-sketch-label", "text", 448, 430, 90, LINE, "Sketch"),
    shape("demo-arrow-2", "arrow", 580, 445, 90, 0),
    shape("demo-ship", "rect", 680, 400, 170, 90),
    shape("demo-ship-label", "text", 740, 430, 80, LINE, "Ship"),
  ];
}

/** Replaces everything on the board with the demo content, as ordinary deletes and inserts. */
export function resetToDemo(doc: Y.Doc, origin: unknown) {
  const objects = doc.getMap<Y.Map<unknown>>("objects");
  const shapes = demoShapes();
  const keys = generateNKeysBetween(null, null, shapes.length);
  doc.transact(() => {
    // Deleting (rather than starting a new document) means old copies kept in
    // people's browsers merge as deleted too, instead of bringing things back.
    for (const id of [...objects.keys()]) objects.delete(id);
    shapes.forEach(({ id, ...fields }, i) => {
      const map = new Y.Map<unknown>();
      for (const [key, value] of Object.entries({ ...fields, z: keys[i] })) map.set(key, value);
      objects.set(id, map);
    });
  }, origin);
}
