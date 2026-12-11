import { useSyncExternalStore } from "react";
import type { CanvasController, EditorSnapshot } from "../engine/controller";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl+";

type ButtonProps = {
  label: string;
  shortcut: string;
  disabled?: boolean;
  onClick(): void;
  children: React.ReactNode;
};

function ToolButton({ label, shortcut, disabled, onClick, children }: ButtonProps) {
  return (
    <button
      type="button"
      className="tool-button"
      aria-label={label}
      title={`${label} (${shortcut})`}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

const icon = {
  undo: <path d="M9 7H5V3M5.5 7.5A7 7 0 1 1 5 13" />,
  redo: <path d="M15 7h4V3M18.5 7.5A7 7 0 1 0 19 13" />,
  front: (
    <>
      <rect x="8" y="8" width="11" height="11" rx="2" className="fill" />
      <path d="M5 15V6a1 1 0 0 1 1-1h9" />
    </>
  ),
  back: (
    <>
      <rect x="5" y="5" width="11" height="11" rx="2" className="fill" />
      <path d="M19 9v9a1 1 0 0 1-1 1H9" />
    </>
  ),
  minus: <path d="M6 12h12" />,
  plus: <path d="M6 12h12M12 6v12" />,
  fit: <path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" />,
};

function Icon({ children }: { children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" className="icon">
      {children}
    </svg>
  );
}

const emptySnapshot: EditorSnapshot = { zoom: 1, selection: [], canUndo: false, canRedo: false };
const noop = () => () => {};

export function Toolbar({ controller }: { controller: CanvasController | null }) {
  const snapshot = useSyncExternalStore(
    controller?.subscribe ?? noop,
    controller?.getSnapshot ?? (() => emptySnapshot),
  );
  const hasSelection = snapshot.selection.length > 0;
  const ready = controller !== null;

  return (
    <nav className="toolbar" aria-label="Board controls">
      <div className="toolbar-group">
        <ToolButton label="Undo" shortcut={`${MOD}Z`} disabled={!snapshot.canUndo} onClick={() => controller?.undo()}>
          <Icon>{icon.undo}</Icon>
        </ToolButton>
        <ToolButton label="Redo" shortcut={`${MOD}Shift+Z`} disabled={!snapshot.canRedo} onClick={() => controller?.redo()}>
          <Icon>{icon.redo}</Icon>
        </ToolButton>
      </div>
      <div className="toolbar-group">
        <ToolButton label="Send to back" shortcut="[" disabled={!hasSelection} onClick={() => controller?.sendToBack()}>
          <Icon>{icon.back}</Icon>
        </ToolButton>
        <ToolButton label="Bring to front" shortcut="]" disabled={!hasSelection} onClick={() => controller?.bringToFront()}>
          <Icon>{icon.front}</Icon>
        </ToolButton>
      </div>
      <div className="toolbar-group">
        <ToolButton label="Zoom out" shortcut={`${MOD}−`} disabled={!ready} onClick={() => controller?.zoomOut()}>
          <Icon>{icon.minus}</Icon>
        </ToolButton>
        <button
          type="button"
          className="zoom-readout"
          title={`Reset to 100% (${MOD}0)`}
          aria-label={`Zoom ${Math.round(snapshot.zoom * 100)}%, reset to 100%`}
          disabled={!ready}
          onClick={() => controller?.resetZoom()}
        >
          {Math.round(snapshot.zoom * 100)}%
        </button>
        <ToolButton label="Zoom in" shortcut={`${MOD}+`} disabled={!ready} onClick={() => controller?.zoomIn()}>
          <Icon>{icon.plus}</Icon>
        </ToolButton>
        <ToolButton label="Fit to content" shortcut="Shift+1" disabled={!ready} onClick={() => controller?.fitToContent()}>
          <Icon>{icon.fit}</Icon>
        </ToolButton>
      </div>
    </nav>
  );
}
