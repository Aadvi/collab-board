import { useEffect, useState, useSyncExternalStore } from "react";
import { nanoid } from "nanoid";
import { connectBoard, type Board } from "../doc/board";
import type { CanvasController, EditorSnapshot } from "../engine/controller";
import { Announcer } from "./Announcer";
import { BoardCanvas } from "./BoardCanvas";
import { ExportDialog } from "./ExportDialog";
import { Notice } from "./Notice";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { Toolbar } from "./Toolbar";
import { ToolPalette } from "./ToolPalette";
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

const emptySnapshot: EditorSnapshot = {
  zoom: 1,
  tool: "select",
  selection: [],
  canUndo: false,
  canRedo: false,
};
const noSubscription = () => () => {};

/** Opens the export dialog with Ctrl/Cmd+Shift+E. */
function useExportShortcut(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "e") {
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  return [open, setOpen];
}

/** Opens the shortcut sheet with `?`, unless the person is typing. */
function useShortcutSheet(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, [contenteditable=true]")) return;
      if (event.key === "?" && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  return [open, setOpen];
}

export function App() {
  const [boardId] = useState(resolveBoardId);
  const board = useBoard(boardId);
  // A state setter is stable, so passing it doesn't remount the canvas.
  const [controller, setController] = useState<CanvasController | null>(null);
  const snapshot = useSyncExternalStore(
    controller?.subscribe ?? noSubscription,
    controller?.getSnapshot ?? (() => emptySnapshot),
  );
  const [shortcutsOpen, setShortcutsOpen] = useShortcutSheet();
  const [exportOpen, setExportOpen] = useExportShortcut();

  return (
    <main className="app">
      {board && <BoardCanvas board={board} onController={setController} />}
      <TopBar board={board} />
      <ToolPalette controller={controller} active={snapshot.tool} />
      <Toolbar
        controller={controller}
        snapshot={snapshot}
        onShowShortcuts={() => setShortcutsOpen(true)}
        onExport={() => setExportOpen(true)}
      />
      <p className="hint">Pick a tool on the left, or press ? for shortcuts.</p>
      <Notice controller={controller} />
      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <ExportDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        controller={controller}
        boardId={boardId}
        selected={snapshot.selection.length}
      />
      <Announcer controller={controller} presence={board?.presence ?? null} />
    </main>
  );
}
