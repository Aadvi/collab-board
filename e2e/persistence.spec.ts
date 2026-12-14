import { RESTART_PORT } from "./ports";
import {
  BLUE,
  clickEllipse,
  drawRect,
  expect,
  expectColor,
  expectStatus,
  newBoard,
  person,
  PINK,
  STICKY,
  STICKY_AT,
  TEAL,
  TEAL_AT,
  TestServer,
  test,
} from "./helpers";

// These tests stop and restart their own server, so they share one and run in order.
test.describe.configure({ mode: "serial" });

// One test serves the app's files from a cache while the server is down. Chrome
// then treats the page as non-local and blocks its socket to localhost
// (Local Network Access); in production the page and socket share a public
// origin, so turn that check off here.
test.use({ launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks"] } });

const server = new TestServer(RESTART_PORT);
test.beforeAll(async () => server.start());
test.afterAll(async () => server.stop());

test.describe("saving", () => {
  test("a board survives a server restart, for a browser that has never seen it", async ({ browser }) => {
    const a = await newBoard(browser, server.origin);
    await drawRect(a.page, { x: 700, y: 120 }, { x: 860, y: 220 });
    await expectColor(a.page, { x: 780, y: 170 }, BLUE);
    await a.context.close(); // leaving saves straight away
    // The test kills the server outright (like a crash), so give the save a
    // moment to reach disk first; a normal shutdown doesn't need this.
    await new Promise((r) => setTimeout(r, 2_000));

    await server.stop();
    await server.start({ keep: true });

    const fresh = await person(browser, a.url); // new context: no local copy
    await expectColor(fresh.page, { x: 780, y: 170 }, BLUE);
    await expectColor(fresh.page, STICKY_AT, STICKY);
  });

  test("with the server down, the board loads from this browser and edits wait to sync", async ({ browser }) => {
    // The test server also serves the app's files. Keep a copy of each so the
    // page itself can still reload while the server is down, as it would from
    // a production CDN; only the sync connection is lost.
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const files = new Map<string, { body: Buffer; contentType: string }>();
    await context.route(`${server.origin}/**`, async (route) => {
      const url = new URL(route.request().url());
      const key = url.pathname === "/" || url.pathname.startsWith("/b/") ? "/index.html" : url.pathname;
      try {
        const response = await route.fetch();
        files.set(key, { body: await response.body(), contentType: response.headers()["content-type"] ?? "" });
        await route.fulfill({ response });
      } catch {
        const file = files.get(key);
        if (file) await route.fulfill({ body: file.body, contentType: file.contentType });
        else await route.abort();
      }
    });
    const page = await context.newPage();
    await page.goto(`${server.origin}/`);
    await expectStatus(page, "connected");
    const a = { context, page, url: page.url() };
    await drawRect(a.page, { x: 700, y: 120 }, { x: 860, y: 220 });
    await expectColor(a.page, { x: 780, y: 170 }, BLUE);

    await server.stop();
    await expectStatus(a.page, "reconnecting");

    await a.page.reload();
    await expect(a.page.locator(".status")).toHaveAttribute("data-status", /connecting|reconnecting/);
    await expectColor(a.page, { x: 780, y: 170 }, BLUE);
    await expectColor(a.page, TEAL_AT, TEAL);

    await clickEllipse(a.page, { x: 760, y: 450 });
    await expect(a.page.locator(".status")).toContainText("1 shape not synced");
    await a.page.reload();
    await expectColor(a.page, { x: 760, y: 450 }, PINK); // kept across the reload

    await server.start({ keep: true });
    await expectStatus(a.page, "connected", 30_000);
    await expect(a.page.locator(".status")).not.toContainText("not synced");

    const b = await person(browser, a.url);
    await expectColor(b.page, { x: 760, y: 450 }, PINK);
  });

  test("deleted starter shapes stay deleted", async ({ browser }) => {
    const a = await newBoard(browser, server.origin);
    await a.page.mouse.click(200, 300);
    await a.page.keyboard.press("Delete");
    await expectColor(a.page, { x: 200, y: 300 }, STICKY, { present: false });
    const url = a.url;
    await a.page.close(); // context (and its local copy) stays
    await new Promise((r) => setTimeout(r, 2_000)); // let the save reach disk, as above

    await server.stop();
    await server.start({ keep: true });

    const again = await a.context.newPage();
    await again.goto(url);
    await expectStatus(again, "connected");
    await again.waitForTimeout(500);
    await expectColor(again, { x: 200, y: 300 }, STICKY, { present: false });

    const fresh = await person(browser, url);
    await fresh.page.waitForTimeout(500);
    await expectColor(fresh.page, { x: 200, y: 300 }, STICKY, { present: false });
    await expectColor(fresh.page, TEAL_AT, TEAL);
  });
});
