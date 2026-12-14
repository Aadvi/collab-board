// Runs the rendering benchmark in headless Chromium and prints a table.
// Usage: npm run bench [-- --sizes 1000,5000,10000 --label before --peers 10]
// Builds are served with `vite preview`; results are saved to bench/results-<label>.json.
// Headless Chromium draws on the CPU, so absolute numbers are slower than a real
// browser; compare runs with each other, and open /bench.html on a laptop for real figures.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, arg, i, all) => (arg.startsWith("--") ? [...pairs, [arg.slice(2), all[i + 1]]] : pairs), []),
);
const sizes = (args.sizes ?? "1000,5000,10000").split(",").map(Number);
const label = args.label ?? "latest";
const peers = Number(args.peers ?? 10);
const port = 4174;

const preview = spawn("npx", ["vite", "preview", "--port", String(port), "--strictPort"], { stdio: "ignore", detached: true });
const stop = () => {
  try {
    process.kill(-preview.pid, "SIGTERM");
  } catch {}
};
process.on("exit", stop);

async function waitForServer() {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://localhost:${port}/bench.html`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("vite preview did not start (run `npx vite build` first)");
}

await waitForServer();
const browser = await chromium.launch();
const results = [];
for (const n of sizes) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("pageerror", (e) => console.error("page error:", e.message));
  await page.goto(`http://localhost:${port}/bench.html?n=${n}&peers=${peers}&auto`);
  await page.waitForSelector("body[data-bench-done]", { timeout: 300_000 });
  const result = await page.evaluate(() => window.__benchResult);
  results.push(result);
  await page.close();

  console.log(`\n${n.toLocaleString()} shapes, ${peers} cursors (${label})`);
  console.log("| Scenario | fps | frame p95 | work p50 | work p95 | work max |");
  console.log("| --- | ---: | ---: | ---: | ---: | ---: |");
  for (const s of result.scenarios) {
    console.log(`| ${s.name} | ${s.fps} | ${s.frameP95} ms | ${s.workP50} ms | ${s.workP95} ms | ${s.workMax} ms |`);
  }
}
await browser.close();
mkdirSync("bench", { recursive: true });
writeFileSync(`bench/results-${label}.json`, JSON.stringify({ label, date: new Date().toISOString(), results }, null, 2) + "\n");
console.log(`\nSaved bench/results-${label}.json`);
stop();
process.exit(0);
