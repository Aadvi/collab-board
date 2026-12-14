import { useEffect, useState, useSyncExternalStore } from "react";
import type { Board, ConnectionStatus } from "../doc/board";
import type { ConnectionSnapshot } from "../doc/connection";
import { PresenceBar } from "./PresenceBar";

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  connecting: "Connecting",
  syncing: "Syncing",
  connected: "Connected",
  reconnecting: "Reconnecting",
  offline: "Offline",
};

const STATUS_HINT: Record<ConnectionStatus, string> = {
  connecting: "Reaching the server. You can start editing now.",
  syncing: "Exchanging changes with the server.",
  connected: "Changes are shared live and saved on the server.",
  reconnecting: "Lost the server. Keep editing; changes are saved on this device and merge when it is back.",
  offline: "No network. Keep editing; changes are saved on this device and merge when you are back online.",
};

const STARTING: ConnectionSnapshot = { status: "connecting", pending: 0 };
const noSubscribe = () => () => {};

function useConnection(board: Board | null): ConnectionSnapshot {
  return useSyncExternalStore(
    board ? board.connection.subscribe : noSubscribe,
    board ? board.connection.getSnapshot : () => STARTING,
  );
}

function pendingLabel(pending: number): string {
  return pending === 1 ? "1 shape not synced" : `${pending} shapes not synced`;
}

function CopyLinkButton() {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (state === "idle") return;
    const timer = window.setTimeout(() => setState("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setState("copied");
    } catch {
      setState("failed");
    }
  };

  return (
    <button type="button" className="button" onClick={copy}>
      {state === "copied" ? "Link copied" : state === "failed" ? "Copy from the address bar" : "Copy link"}
    </button>
  );
}

export function TopBar({ board }: { board: Board | null }) {
  const { status, pending } = useConnection(board);

  return (
    <header className="topbar">
      <div className="panel">
        <span className="wordmark">Collab Board</span>
      </div>
      <div className="panel">
        <PresenceBar presence={board?.presence ?? null} />
        <span className="status" data-status={status} role="status" title={STATUS_HINT[status]}>
          <span className="status-dot" aria-hidden="true" />
          {STATUS_LABEL[status]}
          {pending > 0 && <span className="status-pending">· {pendingLabel(pending)}</span>}
        </span>
        <CopyLinkButton />
      </div>
    </header>
  );
}
