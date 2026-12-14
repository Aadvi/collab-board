import { useEffect, useId, useRef, useState } from "react";
import type { CanvasController } from "../engine/controller";
import { downloadBlob, exportFilename } from "../engine/export";

type Props = { open: boolean; onClose(): void; controller: CanvasController | null; boardId: string; selected: number };

const SCALES = [1, 2, 3] as const;

/** Save the board, or the selection, as a PNG. A native dialog handles focus and Esc. */
export function ExportDialog({ open, onClose, controller, boardId, selected }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [scope, setScope] = useState<"board" | "selection">("board");
  const [scale, setScale] = useState<number>(2);
  const [background, setBackground] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      // Default to the selection when there is one.
      setScope(selected > 0 ? "selection" : "board");
      setNote("");
      dialog.showModal();
    }
    if (!open && dialog.open) dialog.close();
  }, [open, selected]);

  const onExport = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!controller) return;
    setBusy(true);
    try {
      const selectionOnly = scope === "selection" && selected > 0;
      const result = await controller.exportPng({ scale, background, selectionOnly });
      if (!result) {
        setNote("There's nothing on the board to export yet.");
        return;
      }
      downloadBlob(result.blob, exportFilename(boardId, new Date(), selectionOnly));
      onClose();
    } catch {
      setNote("Couldn't create the image. Try a smaller scale.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={ref}
      className="shortcuts export-dialog"
      aria-labelledby={`${id}-title`}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <form className="shortcuts-body" onSubmit={onExport}>
        <header className="shortcuts-header">
          <h2 id={`${id}-title`}>Export as PNG</h2>
        </header>

        <fieldset className="export-field">
          <legend>What to export</legend>
          <label>
            <input type="radio" name="scope" checked={scope === "board"} onChange={() => setScope("board")} />
            Whole board
          </label>
          <label>
            <input type="radio" name="scope" checked={scope === "selection"} disabled={selected === 0} onChange={() => setScope("selection")} />
            Selection{selected > 0 ? ` (${selected} ${selected === 1 ? "shape" : "shapes"})` : " (nothing selected)"}
          </label>
        </fieldset>

        <fieldset className="export-field">
          <legend>Size</legend>
          <div className="export-scales">
            {SCALES.map((s) => (
              <label key={s} className="export-scale">
                <input type="radio" name="scale" checked={scale === s} onChange={() => setScale(s)} />
                {s}×
              </label>
            ))}
          </div>
        </fieldset>

        <label className="export-check">
          <input type="checkbox" checked={background} onChange={(e) => setBackground(e.target.checked)} />
          Board background (off: transparent)
        </label>

        {note && (
          <p className="export-note" role="alert">
            {note}
          </p>
        )}

        <div className="export-actions">
          <button type="button" className="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button button-primary" disabled={busy || !controller}>
            {busy ? "Exporting…" : "Export"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
