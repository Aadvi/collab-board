import { useEffect, useState } from "react";
import { nanoid } from "nanoid";
import { connectBoard, type Board } from "../doc/board";
import { BoardCanvas } from "./BoardCanvas";
import { TopBar } from "./TopBar";

const BOARD_PATH = /^\/b\/([A-Za-z0-9_-]{6,32})\/?$/;

/** Reads the board id from /b/:id, or starts a new board and rewrites the URL. */
function resolveBoardId(): string {
  const match = window.location.pathname.match(BOARD_PATH);
  if (match?.[1]) return match[1];
  const id = nanoid(10);
  window.history.replaceState(null, "", `/b/${id}`);
  return id;
}

function useBoard(boardId: string): Board | null {
  const [board, setBoard] = useState<Board | null>(null);
  useEffect(() => {
    const next = connectBoard(boardId);
    setBoard(next);
    return () => {
      next.destroy();
      setBoard(null);
    };
  }, [boardId]);
  return board;
}

export function App() {
  const [boardId] = useState(resolveBoardId);
  const board = useBoard(boardId);

  return (
    <main className="app">
      {board && <BoardCanvas board={board} />}
      <TopBar board={board} />
      <p className="hint">Open this link in a second tab, then drag a shape to watch it sync.</p>
    </main>
  );
}
