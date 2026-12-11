import { useEffect, useState } from "react";
import type { Board, ConnectionStatus } from "../doc/board";
import { PresenceBar } from "./PresenceBar";

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  connecting: "Connecting",
  connected: "Connected",
  disconnected: "Offline, retrying",
};

function useConnectionStatus(board: Board | null): ConnectionStatus {
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  useEffect(() => {
    if (!board) return;
    setStatus(board.provider.wsconnected ? "connected" : "connecting");
    const onStatus = ({ status: next }: { status: ConnectionStatus }) => setStatus(next);
    board.provider.on("status", onStatus);
    return () => board.provider.off("status", onStatus);
  }, [board]);
  return status;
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
  const status = useConnectionStatus(board);

  return (
    <header className="topbar">
      <div className="panel">
        <span className="wordmark">Collab Board</span>
      </div>
      <div className="panel">
        <PresenceBar presence={board?.presence ?? null} />
        <span className="status" data-status={status} role="status">
          <span className="status-dot" aria-hidden="true" />
          {STATUS_LABEL[status]}
        </span>
        <CopyLinkButton />
      </div>
    </header>
  );
}
