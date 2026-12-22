import { useEffect, useState } from "react";
import type { CanvasController } from "../engine/controller";

/** A short message above the toolbar for a few seconds. Screen readers get it from the announcer. */
export function Notice({ controller }: { controller: CanvasController | null }) {
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!controller) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = controller.subscribeNotices((text) => {
      setMessage(text);
      clearTimeout(timer);
      timer = setTimeout(() => setMessage(null), 5000);
    });
    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, [controller]);

  if (!message) return null;
  return (
    <div className="notice" aria-hidden="true">
      {message}
    </div>
  );
}
