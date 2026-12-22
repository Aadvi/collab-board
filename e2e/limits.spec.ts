import type { Page } from "@playwright/test";
import { LIMITS_PORT } from "./ports";
import { BLUE, drawRect, expect, expectColor, expectStatus, newBoard, person, TestServer, test, type RGB } from "./helpers";

/** New sticky notes (and the demo's) use the default note colour, #FFE88C. */
const NOTE: RGB = [255, 232, 140];

// Timings shortened from 30 days and 1 hour, so the cleanup alarms fire during the test.
const server = new TestServer(LIMITS_PORT, { IDLE_EXPIRY_MS: "2500", DEMO_RESET_MS: "2500" });
test.describe.configure({ mode: "serial" });
test.beforeAll(async () => server.start());
test.afterAll(async () => server.stop());

/** Opens a raw socket to a board's room from inside the page and reports how the server closes it. */
async function closeCodeAfter(page: Page, boardId: string, send: "oversized" | "flood"): Promise<number> {
  return page.evaluate(
    ({ boardId, send }) =>
      new Promise<number>((resolve) => {
        const ws = new WebSocket(`ws://${location.host}/parties/board/${boardId}`);
        ws.binaryType = "arraybuffer";
        ws.onclose = (event) => resolve(event.code);
        ws.onopen = () => {
          if (send === "oversized") ws.send(new Uint8Array(7 * 1024 * 1024));
          // Message type 99 means nothing to the server, so only the rate counts.
          else for (let i = 0; i < 2000; i++) ws.send(new Uint8Array([99]));
        };
        setTimeout(() => resolve(-1), 10_000);
      }),
    { boardId, send },
  );
}

test.describe("limits for a public link", () => {
  test("a message over 6 MB is refused", async ({ browser }) => {
    const a = await newBoard(browser, server.origin);
    expect(await closeCodeAfter(a.page, a.url.split("/").pop()!, "oversized")).toBe(1009);
    await expectStatus(a.page, "connected"); // the real tab is unaffected
  });

  test("a connection flooding the server is cut off", async ({ browser }) => {
    const a = await newBoard(browser, server.origin);
    expect(await closeCodeAfter(a.page, a.url.split("/").pop()!, "flood")).toBe(4429);
    await expectStatus(a.page, "connected");
  });

  test("a board nobody visits expires (30 days in production)", async ({ browser }) => {
    const a = await newBoard(browser, server.origin);
    await drawRect(a.page, { x: 700, y: 120 }, { x: 860, y: 220 });
    await expectColor(a.page, { x: 780, y: 170 }, BLUE);
    await a.context.close();
    await new Promise((r) => setTimeout(r, 5_000));

    const later = await person(browser, a.url);
    await later.page.waitForTimeout(500);
    await expectColor(later.page, { x: 780, y: 170 }, BLUE, { present: false });
  });
});

test.describe("demo board", () => {
  const demo = () => `${server.origin}/b/demo-board`;

  test("opens with its example content and resets after everyone leaves (1 hour in production)", async ({ browser }) => {
    const a = await person(browser, demo());
    await expectColor(a.page, { x: 230, y: 300 }, NOTE); // first "try this" note
    await drawRect(a.page, { x: 900, y: 520 }, { x: 1050, y: 620 });
    await expectColor(a.page, { x: 975, y: 570 }, BLUE);
    await a.context.close();
    await new Promise((r) => setTimeout(r, 5_000));

    const later = await person(browser, demo());
    await later.page.waitForTimeout(500);
    await expectColor(later.page, { x: 975, y: 570 }, BLUE, { present: false });
    await expectColor(later.page, { x: 230, y: 300 }, NOTE);
  });
});
