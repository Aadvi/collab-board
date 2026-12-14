import type { ReactNode } from "react";

/** 24×24 stroke icons. `.fill` parts get a light tint of the current color. */
export const icons = {
  select: <path d="M6 4l12 7-5.5 1.5L10 18z" />,
  rect: <rect x="4" y="6" width="16" height="12" rx="2" />,
  ellipse: <ellipse cx="12" cy="12" rx="8" ry="6.5" />,
  line: <path d="M5 19L19 5" />,
  arrow: <path d="M5 19L19 5M11 5h8v8" />,
  sticky: (
    <>
      <path d="M5 5h14v9l-5 5H5z" className="fill" />
      <path d="M14 19v-5h5" />
    </>
  ),
  text: <path d="M6 6h12M12 6v13M9 19h6" />,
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
  duplicate: (
    <>
      <rect x="8" y="8" width="11" height="11" rx="2" />
      <path d="M16 5H6a1 1 0 0 0-1 1v10" />
    </>
  ),
  trash: <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10 11v5M14 11v5" />,
  minus: <path d="M6 12h12" />,
  plus: <path d="M6 12h12M12 6v12" />,
  fit: <path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" />,
  download: <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14" />,
  keyboard: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <path d="M7 10h.01M11 10h.01M15 10h.01M8 14h8" />
    </>
  ),
};

export function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" className="icon">
      {children}
    </svg>
  );
}

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = isMac ? "⌘" : "Ctrl+";
