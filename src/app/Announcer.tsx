import { useEffect, useRef, useState } from "react";
import type { CanvasController } from "../engine/controller";
import type { Presence } from "../presence/presence";

type Props = { controller: CanvasController | null; presence: Presence | null };

/**
 * A visually hidden live region. Screen readers read out what the board does
 * ("Rectangle added", "2 shapes deleted") and who comes and goes, since none
 * of that is visible to them on the canvas.
 */
export function Announcer({ controller, presence }: Props) {
  const [message, setMessage] = useState("");
  // Alternating a trailing space makes a repeated message ("Undone") read again.
  const flip = useRef(false);
  const say = (text: string) => {
    flip.current = !flip.current;
    setMessage(flip.current ? text : `${text} `);
  };

  useEffect(() => {
    if (!controller) return;
    const unsubscribe = controller.subscribeAnnouncements(say);
    return () => {
      unsubscribe();
    };
  }, [controller]);

  useEffect(() => {
    if (!presence) return;
    let known = new Map(presence.getPeers().map((p) => [p.clientId, p.name]));
    const unsubscribe = presence.subscribe(() => {
      const now = new Map(presence.getPeers().map((p) => [p.clientId, p.name]));
      const joined = [...now].filter(([id]) => !known.has(id)).map(([, name]) => name);
      const left = [...known].filter(([id]) => !now.has(id)).map(([, name]) => name);
      known = now;
      const parts = [...joined.map((n) => `${n} joined`), ...left.map((n) => `${n} left`)];
      if (parts.length > 0) say(parts.join(". "));
    });
    return () => {
      unsubscribe();
    };
  }, [presence]);

  return (
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="announcer">
      {message}
    </div>
  );
}
