// Measures a deployed Collab Board from this computer, with real browsers.
// Usage: node scripts/measure-live.mjs https://collab-board.<subdomain>.workers.dev
// Prints a table and saves bench/live-results.json. Needs `npx playwright install chromium` once.
//
// What it measures:
// - Edit latency: person A moves a shape, how long until person B's screen shows it
// - Load: time to first paint and to "Connected" on a fresh browser, and how much was downloaded
// - Offline merge: A edits while offline; how long after reconnecting until B sees it
// - 10 cursors: B's frame rate while 9 other people move their cursors. The 9 are
//   lightweight clients connecting over the real network (not 9 more browsers,
//   which would measure this computer's CPU instead of the app).
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import YProvider from "y-partyserver/provider";
import * as Y from "yjs";

const origin = (process.argv[2] ?? "").replace(/\/$/, "");
if (!/^https?:\/\//.test(origin)) {
  console.error("Usage: node scripts/measure-live.mjs https://collab-board.<subdomain>.workers.dev");
  process.exit(1);
}
const SAMPLES = Number(process.env.SAMPLES ?? 40);
const VIEWPORT = { width: 1100, height: 700 };
// The starter rectangle covers x 440–610 at 100% zoom; this point is just inside its left edge.
const PROBE = { x: 446, y: 315 };

const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
};
const ms = (v) => `${Math.round(v)} ms`;

const browser = await chromium.launch();
const open = async (url) => {
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForSelector('.status[data-status="connected"]', { timeout: 30_000 });
  return { context, page };
};

/** In B's page: resolves with Date.now() when the pixel at PROBE stops (or starts) being the starter rectangle's teal. */
const watchProbe = (page, wantTeal) =>
  page.evaluate(
    ({ x, y, wantTeal }) =>
      new Promise((resolve) => {
        const canvas = document.querySelector("canvas.board-canvas");
        const ctx = canvas.getContext("2d");
        const d = devicePixelRatio;
        const isTeal = () => {
          const [r, g, b] = ctx.getImageData(x * d, y * d, 1, 1).data;
          return Math.abs(r - 143) + Math.abs(g - 211) + Math.abs(b - 200) < 40;
        };
        const started = Date.now();
        const check = () => {
          if (isTeal() === wantTeal) resolve(Date.now());
          else if (Date.now() - started > 15_000) resolve(-1);
          else requestAnimationFrame(check);
        };
        check();
      }),
    { ...PROBE, wantTeal },
  );

/** A selects the starter rectangle with the keyboard, ready to nudge it with Shift+Arrow (10 px). */
async function selectProbe(page) {
  await page.locator("canvas.board-canvas").focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab"); // 1: the sticky note
  await page.keyboard.press("Tab"); // 2: the rectangle
}

const results = { origin, date: new Date().toISOString(), samples: SAMPLES };

// ---- Edit latency ----
{
  const a = await open(`${origin}/`);
  const url = a.page.url();
  const b = await open(url);
  await selectProbe(a.page);
  await b.page.waitForTimeout(1000);
  const latencies = [];
  for (let i = 0; i < SAMPLES; i++) {
    const right = i % 2 === 0; // move right (probe leaves teal), then back left
    const seen = watchProbe(b.page, !right);
    const sent = await a.page.evaluate(() => Date.now());
    await a.page.keyboard.press(right ? "Shift+ArrowRight" : "Shift+ArrowLeft");
    const at = await seen;
    if (at > 0) latencies.push(at - sent);
    await a.page.waitForTimeout(250);
  }
  results.editLatency = { median: percentile(latencies, 0.5), p95: percentile(latencies, 0.95), max: Math.max(...latencies), n: latencies.length };
  await a.context.close();
  await b.context.close();
}

// ---- Load ----
{
  const runs = [];
  for (let i = 0; i < 5; i++) {
    const context = await browser.newContext({ viewport: VIEWPORT });
    const page = await context.newPage();
    const start = Date.now();
    await page.goto(`${origin}/`);
    await page.waitForSelector('.status[data-status="connected"]', { timeout: 30_000 });
    const connected = Date.now() - start;
    const timing = await page.evaluate(() => {
      const paint = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0;
      const nav = performance.getEntriesByType("navigation")[0];
      const resources = performance.getEntriesByType("resource");
      const sum = (list) => list.reduce((s, r) => s + (r.transferSize || 0), 0);
      return {
        firstPaint: paint,
        bytes: (nav?.transferSize ?? 0) + sum(resources),
        jsBytes: sum(resources.filter((r) => r.name.endsWith(".js"))),
      };
    });
    runs.push({ connected, ...timing });
    await context.close();
  }
  results.load = {
    firstPaintMedian: percentile(runs.map((r) => r.firstPaint), 0.5),
    connectedMedian: percentile(runs.map((r) => r.connected), 0.5),
    transferredKB: Math.round(percentile(runs.map((r) => r.bytes), 0.5) / 1024),
    jsTransferredKB: Math.round(percentile(runs.map((r) => r.jsBytes), 0.5) / 1024),
  };
}

// ---- Offline merge ----
{
  const a = await open(`${origin}/`);
  const b = await open(a.page.url());
  await selectProbe(a.page);
  const merges = [];
  for (let i = 0; i < 5; i++) {
    const right = i % 2 === 0;
    await a.context.setOffline(true);
    await a.page.waitForSelector('.status[data-status="offline"]');
    await a.page.keyboard.press(right ? "Shift+ArrowRight" : "Shift+ArrowLeft");
    await a.page.waitForTimeout(1000);
    const seen = watchProbe(b.page, !right);
    const back = await a.page.evaluate(() => Date.now());
    await a.context.setOffline(false);
    const at = await seen;
    if (at > 0) merges.push(at - back);
    await a.page.waitForSelector('.status[data-status="connected"]');
    await a.page.waitForTimeout(500);
  }
  results.offlineMerge = { median: percentile(merges, 0.5), max: Math.max(...merges), n: merges.length };
  await a.context.close();
  await b.context.close();
}

// ---- 10 cursors ----
{
  const b = await open(`${origin}/`);
  const boardId = b.page.url().split("/").pop();
  const { host, protocol } = new URL(origin);
  const colors = ["#E5484D", "#F76B15", "#D6A100", "#30A46C", "#12A594", "#0090FF", "#6E56CF", "#C2298A", "#E5484D"];
  const peers = colors.map((color, i) => {
    const doc = new Y.Doc();
    const provider = new YProvider(host, boardId, doc, { party: "board", protocol: protocol === "https:" ? "wss" : "ws" });
    provider.awareness.setLocalState({ joined: Date.now(), user: { name: `Test ${i + 1}`, color }, cursor: null, selection: [], editing: null });
    return { doc, provider };
  });
  await b.page.waitForFunction(() => document.querySelectorAll(".avatar-stack .avatar").length >= 5, null, { timeout: 30_000 });
  // Each simulated person moves their cursor in circles at the app's real send rate (about 30 a second).
  const start = Date.now();
  const timer = setInterval(() => {
    const t = (Date.now() - start) / 1000;
    peers.forEach(({ provider }, i) =>
      provider.awareness.setLocalStateField("cursor", { x: 550 + Math.cos(t * 1.3 + i) * (150 + i * 12), y: 350 + Math.sin(t * 1.7 + i) * 120 }),
    );
  }, 33);
  const fps = await b.page.evaluate(
    () =>
      new Promise((resolve) => {
        let frames = 0;
        const begin = performance.now();
        const step = (now) => {
          frames++;
          if (now - begin < 5000) requestAnimationFrame(step);
          else resolve((frames * 1000) / (now - begin));
        };
        requestAnimationFrame(step);
      }),
  );
  clearInterval(timer);
  results.tenCursors = { observerFps: Math.round(fps * 10) / 10, others: peers.length };
  for (const { provider, doc } of peers) {
    provider.destroy();
    doc.destroy();
  }
  await b.context.close();
}

await browser.close();

console.log(`\nLive measurements: ${origin}\n`);
console.log("| Measure | Result | Target |");
console.log("| --- | ---: | ---: |");
console.log(`| Edit latency, A to B's screen (median) | ${ms(results.editLatency.median)} | < 100 ms |`);
console.log(`| Edit latency (p95) | ${ms(results.editLatency.p95)} | |`);
console.log(`| First paint, fresh browser (median) | ${ms(results.load.firstPaintMedian)} | |`);
console.log(`| Page open to "Connected" (median) | ${ms(results.load.connectedMedian)} | |`);
console.log(`| Downloaded on first visit | ${results.load.transferredKB} KB (JS ${results.load.jsTransferredKB} KB) | < 250 KB |`);
console.log(`| Offline edit visible to others after reconnecting (median) | ${ms(results.offlineMerge.median)} | < 2 s |`);
console.log(`| Frame rate with 9 other people's cursors moving | ${results.tenCursors.observerFps} fps | 60 fps |`);

mkdirSync("bench", { recursive: true });
writeFileSync("bench/live-results.json", JSON.stringify(results, null, 2) + "\n");
console.log("\nSaved bench/live-results.json");
process.exit(0);
