// Starts `wrangler dev` for the browser tests, serving the built client from dist/.
// Usage: node e2e/server.mjs <port> [--keep]
// Each port gets its own storage folder, wiped on start unless --keep is passed
// (the persistence tests restart a server and expect its boards to still be there).
import { spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";

const port = process.argv[2] ?? "8790";
const keep = process.argv.includes("--keep");
const state = `.wrangler/e2e-${port}`;

if (!existsSync("dist/index.html")) {
  console.error("dist/ is missing: run `npx vite build` first (npm run e2e does this).");
  process.exit(1);
}
if (!keep) rmSync(state, { recursive: true, force: true });

const child = spawn(
  "npx",
  ["wrangler", "dev", "--port", port, "--persist-to", state, "--inspector-port", String(Number(port) + 1000)],
  { stdio: "inherit", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } },
);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 0));
