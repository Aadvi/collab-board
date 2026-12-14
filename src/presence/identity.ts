/** Who this person is on the board: shown on their cursor, selections and avatar. */
export type Identity = { name: string; color: string };

/** Cursor and avatar colors: saturated enough to read on the light canvas, distinct from each other. */
export const PRESENCE_COLORS = [
  "#E5484D", // red
  "#F76B15", // orange
  "#D6A100", // amber
  "#30A46C", // green
  "#12A594", // teal
  "#0090FF", // blue
  "#6E56CF", // violet
  "#C2298A", // pink
] as const;

const ADJECTIVES = [
  "Brave", "Calm", "Clever", "Curious", "Eager", "Gentle", "Happy", "Jolly",
  "Kind", "Lively", "Lucky", "Merry", "Nimble", "Quick", "Quiet", "Swift",
];
const ANIMALS = [
  "Otter", "Fox", "Panda", "Koala", "Falcon", "Heron", "Lynx", "Owl",
  "Badger", "Dolphin", "Gecko", "Hare", "Ibis", "Marten", "Puffin", "Wren",
];

export const MAX_NAME_LENGTH = 24;

const DARK_TEXT = "#111827";
const LIGHT_TEXT = "#FFFFFF";

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG contrast ratio between two #rrggbb colours (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** White or near-black, whichever reads better on a person's colour (initials, name tags). */
export function textColorOn(background: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(background)) return LIGHT_TEXT;
  return contrastRatio(background, LIGHT_TEXT) >= contrastRatio(background, DARK_TEXT) ? LIGHT_TEXT : DARK_TEXT;
}
/** A name the person picked themselves: shared by all their tabs. */
const CHOSEN_KEY = "collab-board:identity";
/** This tab's identity, so a reload keeps the same name and color. */
const TAB_KEY = "collab-board:tab-identity";

/** A random friendly name and color. `random` is injectable for tests. */
export function randomIdentity(random: () => number = Math.random): Identity {
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  return { name: `${pick(ADJECTIVES)} ${pick(ANIMALS)}`, color: pick(PRESENCE_COLORS) };
}

/** Trims and shortens a typed name; falls back when it ends up empty. */
export function cleanName(name: string, fallback: string): string {
  const cleaned = name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
  return cleaned || fallback;
}

/** Validates an identity read back from storage or from another client. */
export function isIdentity(value: unknown): value is Identity {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.name === "string" &&
    v.name.length > 0 &&
    v.name.length <= MAX_NAME_LENGTH &&
    typeof v.color === "string" &&
    /^#[0-9a-f]{6}$/i.test(v.color)
  );
}

/**
 * This tab's identity. A random one is per tab, so two tabs in the same browser
 * show up as two different people (which is how most people try the demo).
 * A name someone chose themselves is used by all their tabs.
 * Storage can be missing or blocked, so every access is guarded.
 */
export function loadIdentity(): { identity: Identity; chosen: boolean } {
  const chosen = readStored(() => window.localStorage, CHOSEN_KEY);
  const forTab = readStored(() => window.sessionStorage, TAB_KEY);
  if (forTab) return { identity: forTab, chosen: sameIdentity(forTab, chosen) };
  const identity = chosen ?? randomIdentity();
  writeStored(() => window.sessionStorage, TAB_KEY, identity);
  return { identity, chosen: chosen !== null };
}

/** Replaces this tab's random identity, for example when a duplicated tab copied it. */
export function saveTabIdentity(identity: Identity) {
  writeStored(() => window.sessionStorage, TAB_KEY, identity);
}

export function sameIdentity(a: Identity | null, b: Identity | null): boolean {
  return a !== null && b !== null && a.name === b.name && a.color === b.color;
}

/** Saves a name and color the person chose, for this tab and their future tabs. */
export function saveIdentity(identity: Identity) {
  writeStored(() => window.sessionStorage, TAB_KEY, identity);
  writeStored(() => window.localStorage, CHOSEN_KEY, identity);
}

function readStored(storage: () => Storage, key: string): Identity | null {
  try {
    const raw = storage().getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isIdentity(parsed) ? parsed : null;
  } catch {
    return null; // Private mode or blocked storage.
  }
}

function writeStored(storage: () => Storage, key: string, identity: Identity) {
  try {
    storage().setItem(key, JSON.stringify(identity));
  } catch {
    // Not saved; the identity still works for this visit.
  }
}

/** One or two capital letters for an avatar: "Quick Otter" → "QO". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? (parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "") : name.slice(0, 2);
  return letters.toUpperCase();
}
