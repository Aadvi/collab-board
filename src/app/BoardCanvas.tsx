import { useEffect, useRef } from "react";
import type { Board } from "../doc/board";
import { CanvasController } from "../engine/controller";

/** Mounts the canvas once; everything after that happens in CanvasController. */
export function BoardCanvas({ board }: { board: Board }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const controller = new CanvasController(canvas, board);
    return () => controller.destroy();
  }, [board]);

  return (
    <canvas
      ref={canvasRef}
      className="board-canvas"
      aria-label="Whiteboard. Drag shapes with a pointer; keyboard support arrives in a later version."
    />
  );
}
