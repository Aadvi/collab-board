import { spawn, type ChildProcess } from "node:child_process";
import { expect, test as base, type Browser, type BrowserContext, type Page } from "@playwright/test";

const pageErrors: string[] = [];

/** Playwright's `test`, failing any test during which a page threw an uncaught error. */
export const test = base.extend<{ noPageErrors: void }>({
  noPageErrors: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      pageErrors.length = 0;
      await use();
      expect(pageErrors, "uncaught errors in the page").toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export type RGB = readonly [number, number, number];

// Colours as drawn on the canvas (see src/doc/types.ts and the seed shapes in model.ts).
export const STICKY: RGB = [255, 217, 102]; // starter sticky, #FFD966
export const TEAL: RGB = [143, 211, 200]; // starter rectangle, #8FD3C8
export const BLUE: RGB = [207, 224, 255]; // new rectangle, #CFE0FF
export const PINK: RGB = [249, 210, 228]; // new ellipse, #F9D2E4

// Where the starter shapes sit at 100% zoom (screen ≈ world on a new board).
export const STICKY_AT = { x: 250, y: 280 };
export const TEAL_AT = { x: 525, y: 315 };

/** An empty spot to click to clear the selection. */
export const EMPTY_SPOT = { x: 1000, y: 620 };

export type Person = { context: BrowserContext; page: Page };

/**
 * A separate person: their own browser context, so no shared storage and no
 * BroadcastChannel shortcut between them. They can only reach each other
 * through the server, like two different computers.
 */
export async function person(browser: Browser, url: string): Promise<Person> {
  const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
  const page = await context.newPage();
  failOnPageErrors(page);
  await page.goto(url);
  await expectStatus(page, "connected");
  return { context, page };
}

/** Opens a new board (the app redirects / to /b/:id) and returns its URL. */
export async function newBoard(browser: Browser, origin: string): Promise<Person & { url: string }> {
  const p = await person(browser, `${origin}/`);
  await expect(p.page).toHaveURL(/\/b\/[\w-]+$/);
  return { ...p, url: p.page.url() };
}

export function failOnPageErrors(page: Page) {
  page.on("pageerror", (error) => pageErrors.push(error.message));
}

export async function expectStatus(page: Page, status: string, timeout = 15_000) {
  await expect(page.locator(".status")).toHaveAttribute("data-status", status, { timeout });
}

/**
 * Pixels in a (2r+1)² square around a point (CSS pixels), as the person sees
 * them: the board's stacked canvas layers composited bottom to top.
 */
export async function pixelsNear(page: Page, x: number, y: number, r = 0): Promise<RGB[]> {
  return page.evaluate(
    ({ x, y, r }) => {
      const layers = [...document.querySelectorAll<HTMLCanvasElement>("canvas.board-canvas, canvas.board-layer")];
      const d = devicePixelRatio;
      const size = Math.max(1, Math.round((2 * r + 1) * d));
      const out = document.createElement("canvas");
      out.width = size;
      out.height = size;
      const ctx = out.getContext("2d")!;
      for (const layer of layers) ctx.drawImage(layer, (x - r) * d, (y - r) * d, size, size, 0, 0, size, size);
      const data = ctx.getImageData(0, 0, size, size).data;
      const pixels: [number, number, number][] = [];
      for (let i = 0; i < data.length; i += 4) pixels.push([data[i]!, data[i + 1]!, data[i + 2]!]);
      return pixels;
    },
    { x, y, r },
  );
}

export function hasColor(pixels: readonly RGB[], color: RGB, tolerance = 40): boolean {
  return pixels.some((p) => Math.abs(p[0] - color[0]) + Math.abs(p[1] - color[1]) + Math.abs(p[2] - color[2]) < tolerance);
}

/** Waits until the canvas shows (or stops showing) a colour near a point. */
export async function expectColor(page: Page, at: { x: number; y: number }, color: RGB, { present = true, r = 0, timeout = 10_000 } = {}) {
  await expect
    .poll(async () => hasColor(await pixelsNear(page, at.x, at.y, r), color), { timeout, message: `colour ${color} at ${at.x},${at.y}` })
    .toBe(present);
}

export async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12);
  }
  await page.mouse.up();
}

/** Draws a rectangle by dragging with the R tool, then clears the selection. */
export async function drawRect(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.keyboard.press("r");
  await drag(page, from, to);
  await page.mouse.click(EMPTY_SPOT.x, EMPTY_SPOT.y);
}

/** Adds a default-size ellipse centred near a point with the O tool. */
export async function clickEllipse(page: Page, at: { x: number; y: number }) {
  await page.keyboard.press("o");
  await page.mouse.click(at.x, at.y);
  await page.mouse.click(EMPTY_SPOT.x, EMPTY_SPOT.y);
}

/** The person's own presence colour, read from their avatar. */
export async function ownColor(page: Page): Promise<RGB> {
  const css = await page.locator(".avatar-you").evaluate((el) => getComputedStyle(el).backgroundColor);
  const [r, g, b] = (css.match(/\d+/g) ?? []).map(Number);
  return [r ?? 0, g ?? 0, b ?? 0];
}

/**
 * A wrangler dev server the test controls, for checks that need a restart.
 * `keep` reuses the previous run's storage instead of wiping it.
 */
export class TestServer {
  private child: ChildProcess | null = null;
  constructor(
    readonly port: number,
    /** Worker variables, e.g. { IDLE_EXPIRY_MS: "2000" }. */
    private readonly vars: Record<string, string> = {},
  ) {}

  get origin() {
    return `http://localhost:${this.port}`;
  }

  async start({ keep = false } = {}) {
    const args = [
      "e2e/server.mjs",
      String(this.port),
      ...(keep ? ["--keep"] : []),
      ...Object.entries(this.vars).flatMap(([name, value]) => ["--var", `${name}:${value}`]),
    ];
    // Own process group, so stop() also ends wrangler and its workerd child.
    this.child = spawn(process.execPath, args, { detached: true, stdio: "ignore" });
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${this.origin}/`);
        if (res.ok) return;
      } catch {
        // not up yet
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error(`test server on ${this.port} did not start`);
  }

  async stop() {
    const child = this.child;
    this.child = null;
    if (!child?.pid) return;
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // already gone
    }
    // Wait for the port to free up.
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      try {
        await fetch(`${this.origin}/`);
      } catch {
        return;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}
