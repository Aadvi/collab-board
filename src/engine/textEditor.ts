import type { Box } from "./math/geometry";
import { TEXT } from "./painters";

export type EditorPlacement = {
  /** Screen-space box to cover. */
  box: Box;
  zoom: number;
  /** Inner padding in world units. */
  padding: number;
  /** Text objects grow to fit as you type; sticky notes keep their size. */
  autoGrow: boolean;
};

/**
 * A textarea laid over the canvas while a sticky note or text object is edited.
 * Its font, padding and line height are the canvas text metrics scaled by zoom,
 * so the text doesn't jump when editing starts or ends.
 */
export class TextEditor {
  private el: HTMLTextAreaElement | null = null;
  private onDone: ((value: string | null) => void) | null = null;
  private placement: EditorPlacement | null = null;

  constructor(private readonly host: HTMLElement) {}

  get isOpen(): boolean {
    return this.el !== null;
  }

  /** Opens the editor. `onDone` receives the text on commit, or null when cancelled. */
  open(placement: EditorPlacement, value: string, onDone: (value: string | null) => void) {
    this.close(null);
    const el = document.createElement("textarea");
    el.className = "text-editor";
    el.value = value;
    el.spellcheck = true;
    el.setAttribute("aria-label", "Edit text");
    el.addEventListener("keydown", this.onKeyDown);
    el.addEventListener("input", this.onInput);
    el.addEventListener("blur", this.onBlur);
    this.el = el;
    this.onDone = onDone;
    this.host.appendChild(el);
    this.place(placement);
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }

  /** Re-positions the editor, for example after a pan, zoom or remote move. */
  place(placement: EditorPlacement) {
    const el = this.el;
    if (!el) return;
    this.placement = placement;
    const { box, zoom, padding } = placement;
    el.style.left = `${box.x}px`;
    el.style.top = `${box.y}px`;
    el.style.width = `${box.w}px`;
    el.style.fontSize = `${TEXT.fontSize * zoom}px`;
    el.style.lineHeight = `${TEXT.lineHeight * zoom}px`;
    el.style.padding = `${padding * zoom}px`;
    el.style.fontFamily = TEXT.fontFamily;
    if (placement.autoGrow) {
      el.style.height = "auto";
      el.style.height = `${Math.max(box.h, el.scrollHeight)}px`;
    } else {
      el.style.height = `${box.h}px`;
    }
  }

  /** Finishes editing, reporting `value` (null = cancelled) to the opener. */
  close(value: string | null) {
    const el = this.el;
    if (!el) return;
    const done = this.onDone;
    this.el = null;
    this.onDone = null;
    this.placement = null;
    el.removeEventListener("keydown", this.onKeyDown);
    el.removeEventListener("input", this.onInput);
    el.removeEventListener("blur", this.onBlur);
    el.remove();
    done?.(value);
  }

  commit() {
    if (this.el) this.close(this.el.value);
  }

  private onKeyDown = (event: KeyboardEvent) => {
    // Escape or Cmd/Ctrl+Enter finishes editing and keeps the text.
    if (event.key === "Escape" || (event.key === "Enter" && (event.metaKey || event.ctrlKey))) {
      event.preventDefault();
      event.stopPropagation();
      this.commit();
    }
  };

  private onInput = () => {
    if (this.placement?.autoGrow) this.place(this.placement);
  };

  private onBlur = () => this.commit();
}
