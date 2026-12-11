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
      aria-label="Whiteboard. Drag shapes to move them; hold Space and drag, or scroll, to pan."
    />
  );
}
