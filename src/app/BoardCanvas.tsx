import { useEffect, useRef } from "react";
import type { Board } from "../doc/board";
import { CanvasController } from "../engine/controller";

type Props = {
  board: Board;
  onController(controller: CanvasController | null): void;
};

/** Mounts the canvas once; everything after that happens in CanvasController. */
export function BoardCanvas({ board, onController }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const controller = new CanvasController(canvas, board.model, board.presence);
    onController(controller);
    return () => {
      onController(null);
      controller.destroy();
    };
  }, [board, onController]);

  return (
    <canvas
      ref={canvasRef}
      className="board-canvas"
      tabIndex={0}
      role="application"
      aria-roledescription="whiteboard"
      aria-label="Whiteboard. Tab and Shift+Tab move between shapes, arrow keys move the selected shape, Enter edits its text, Delete removes it. Pick a tool and press Enter to add a shape. Press ? for all shortcuts."
    />
  );
}
