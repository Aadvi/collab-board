import { useEffect, useRef } from "react";
import { MOD } from "./icons";
import { TOOLS } from "./ToolPalette";

const GROUPS: { title: string; rows: [string, string][] }[] = [
  {
    title: "Tools",
    rows: TOOLS.map(({ label, key }) => [label, key]),
  },
  {
    title: "Editing",
    rows: [
      ["Edit sticky note or text", "Double-click, Enter"],
      ["Finish editing text", `Esc, ${MOD}Enter`],
      ["Duplicate", `${MOD}D`],
      ["Delete", "Delete, Backspace"],
      ["Select all", `${MOD}A`],
      ["Add to selection", "Shift+click"],
      ["Square shapes, 45° lines", "Hold Shift while drawing"],
      ["Bring to front, send to back", "], ["],
      ["Undo, redo (your own edits)", `${MOD}Z, ${MOD}Shift+Z`],
    ],
  },
  {
    title: "View",
    rows: [
      ["Pan", "Scroll, Space+drag"],
      ["Zoom", `Pinch, ${MOD}scroll`],
      ["Zoom in, out, 100%", `${MOD}+, ${MOD}−, ${MOD}0`],
      ["Fit to content", "Shift+1"],
      ["Cancel, deselect", "Esc"],
    ],
  },
];

type Props = { open: boolean; onClose(): void };

/** The keyboard cheat sheet, opened with `?`. A native dialog handles focus and Esc. */
export function ShortcutsDialog({ open, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="shortcuts"
      aria-labelledby="shortcuts-title"
      onClose={onClose}
      onClick={(event) => {
        // Clicking the backdrop (the dialog element itself) closes it.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="shortcuts-body">
        <header className="shortcuts-header">
          <h2 id="shortcuts-title">Keyboard shortcuts</h2>
          <button type="button" className="button" onClick={onClose}>
            Close
          </button>
        </header>
        <div className="shortcuts-groups">
          {GROUPS.map((group) => (
            <section key={group.title}>
              <h3>{group.title}</h3>
              <dl>
                {group.rows.map(([action, keys]) => (
                  <div key={action} className="shortcut-row">
                    <dt>{action}</dt>
                    <dd>{keys}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </dialog>
  );
}
