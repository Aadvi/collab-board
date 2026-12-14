import type { ReactNode } from "react";
import type { CanvasController, EditorSnapshot } from "../engine/controller";
import { Icon, icons, MOD } from "./icons";

type ButtonProps = {
  label: string;
  shortcut: string;
  disabled?: boolean;
  onClick(): void;
  children: ReactNode;
};

export function ToolButton({ label, shortcut, disabled, onClick, children }: ButtonProps) {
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

type Props = {
  controller: CanvasController | null;
  snapshot: EditorSnapshot;
  onShowShortcuts(): void;
  onExport(): void;
};

export function Toolbar({ controller, snapshot, onShowShortcuts, onExport }: Props) {
  const hasSelection = snapshot.selection.length > 0;
  const ready = controller !== null;

  return (
    <nav className="toolbar" aria-label="Board controls">
      <div className="toolbar-group">
        <ToolButton label="Undo" shortcut={`${MOD}Z`} disabled={!snapshot.canUndo} onClick={() => controller?.undo()}>
          <Icon>{icons.undo}</Icon>
        </ToolButton>
        <ToolButton label="Redo" shortcut={`${MOD}Shift+Z`} disabled={!snapshot.canRedo} onClick={() => controller?.redo()}>
          <Icon>{icons.redo}</Icon>
        </ToolButton>
      </div>
      <div className="toolbar-group">
        <ToolButton label="Duplicate" shortcut={`${MOD}D`} disabled={!hasSelection} onClick={() => controller?.duplicateSelection()}>
          <Icon>{icons.duplicate}</Icon>
        </ToolButton>
        <ToolButton label="Delete" shortcut="Delete" disabled={!hasSelection} onClick={() => controller?.deleteSelection()}>
          <Icon>{icons.trash}</Icon>
        </ToolButton>
        <ToolButton label="Send to back" shortcut="[" disabled={!hasSelection} onClick={() => controller?.sendToBack()}>
          <Icon>{icons.back}</Icon>
        </ToolButton>
        <ToolButton label="Bring to front" shortcut="]" disabled={!hasSelection} onClick={() => controller?.bringToFront()}>
          <Icon>{icons.front}</Icon>
        </ToolButton>
      </div>
      <div className="toolbar-group">
        <ToolButton label="Zoom out" shortcut={`${MOD}−`} disabled={!ready} onClick={() => controller?.zoomOut()}>
          <Icon>{icons.minus}</Icon>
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
          <Icon>{icons.plus}</Icon>
        </ToolButton>
        <ToolButton label="Fit to content" shortcut="Shift+1" disabled={!ready} onClick={() => controller?.fitToContent()}>
          <Icon>{icons.fit}</Icon>
        </ToolButton>
      </div>
      <div className="toolbar-group">
        <ToolButton label="Export as PNG" shortcut={`${MOD}Shift+E`} disabled={!ready} onClick={onExport}>
          <Icon>{icons.download}</Icon>
        </ToolButton>
        <ToolButton label="Keyboard shortcuts" shortcut="?" onClick={onShowShortcuts}>
          <Icon>{icons.keyboard}</Icon>
        </ToolButton>
      </div>
    </nav>
  );
}
