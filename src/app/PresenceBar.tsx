import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { Peer, Presence } from "../presence/presence";
import { cleanName, initials, MAX_NAME_LENGTH, PRESENCE_COLORS, saveIdentity, textColorOn } from "../presence/identity";

const MAX_AVATARS = 4;
const noSubscription = () => () => {};
const NO_PEERS: readonly Peer[] = [];

function Avatar({ name, color, you }: { name: string; color: string; you?: boolean }) {
  return (
    <span className={you ? "avatar avatar-you" : "avatar"} style={{ background: color, color: textColorOn(color) }} title={you ? `${name} (you)` : name}>
      {initials(name)}
    </span>
  );
}

/** Who else is on the board, plus your own avatar, which opens a name and color editor. */
export function PresenceBar({ presence }: { presence: Presence | null }) {
  const peers = useSyncExternalStore(presence?.subscribe ?? noSubscription, () => presence?.getPeers() ?? NO_PEERS);
  const [, rerender] = useState(0);
  const [editing, setEditing] = useState(false);
  const me = presence?.identity;

  const shown = peers.slice(0, MAX_AVATARS);
  const extra = peers.length - shown.length;
  const others = peers.length === 1 ? "1 other person" : `${peers.length} other people`;

  return (
    <div className="presence">
      {peers.length > 0 && (
        <div className="avatar-stack" role="list" aria-label={`${others} on this board`}>
          {shown.map((peer) => (
            <span role="listitem" key={peer.clientId}>
              <Avatar name={peer.name} color={peer.color} />
            </span>
          ))}
          {extra > 0 && (
            <span role="listitem" className="avatar avatar-more" title={peers.slice(MAX_AVATARS).map((p) => p.name).join(", ")}>
              +{extra}
            </span>
          )}
        </div>
      )}
      {me && (
        <div className="identity">
          <button
            type="button"
            className="identity-button"
            aria-expanded={editing}
            aria-haspopup="dialog"
            onClick={() => setEditing((open) => !open)}
          >
            <Avatar name={me.name} color={me.color} you />
            <span className="identity-name">{me.name}</span>
          </button>
          {editing && presence && (
            <IdentityEditor
              name={me.name}
              color={me.color}
              onSave={(name, color) => {
                const identity = { name: cleanName(name, me.name), color };
                presence.setIdentity(identity);
                saveIdentity(identity);
                setEditing(false);
                rerender((n) => n + 1);
              }}
              onClose={() => setEditing(false)}
            />
          )}
        </div>
      )}
    </div>
  );
}

type EditorProps = {
  name: string;
  color: string;
  onSave(name: string, color: string): void;
  onClose(): void;
};

function IdentityEditor({ name, color, onSave, onClose }: EditorProps) {
  const [draftName, setDraftName] = useState(name);
  const [draftColor, setDraftColor] = useState(color);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLFormElement>(null);
  const titleId = useId();
  const inputId = useId();

  useEffect(() => {
    inputRef.current?.select();
    const onPointerDown = (event: PointerEvent) => {
      if (panelRef.current && !panelRef.current.parentElement?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [onClose]);

  return (
    <form
      ref={panelRef}
      className="identity-editor"
      role="dialog"
      aria-labelledby={titleId}
      onSubmit={(event) => {
        event.preventDefault();
        onSave(draftName, draftColor);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <h2 id={titleId}>How others see you</h2>
      <label htmlFor={inputId}>Name</label>
      <input
        id={inputId}
        ref={inputRef}
        value={draftName}
        maxLength={MAX_NAME_LENGTH}
        autoComplete="nickname"
        onChange={(event) => setDraftName(event.target.value)}
      />
      <fieldset>
        <legend>Color</legend>
        <div className="swatches">
          {PRESENCE_COLORS.map((c) => (
            <label key={c} className="swatch" style={{ background: c }}>
              <input
                type="radio"
                name="presence-color"
                value={c}
                checked={draftColor === c}
                onChange={() => setDraftColor(c)}
                aria-label={c}
              />
            </label>
          ))}
        </div>
      </fieldset>
      <div className="identity-actions">
        <button type="button" className="button" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="button button-primary">
          Save
        </button>
      </div>
    </form>
  );
}
