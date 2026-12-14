import {
  BLUE,
  drag,
  drawRect,
  EMPTY_SPOT,
  expect,
  expectColor,
  expectStatus,
  newBoard,
  person,
  STICKY,
  test,
} from "./helpers";

/**
 * What Chrome's DevTools "Offline" does to an open socket: it stays open, and
 * frames sent or received meanwhile are silently dropped. Playwright's own
 * offline mode doesn't reproduce this, so it is simulated in the page.
 */
const DROP_FRAMES_WHILE_OFFLINE = () => {
  let offline = false;
  (window as unknown as { __setOffline(v: boolean): void }).__setOffline = (value: boolean) => {
    offline = value;
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => !offline });
    window.dispatchEvent(new Event(value ? "offline" : "online"));
  };
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (this: WebSocket, data) {
    if (!offline) send.call(this, data);
  };
  const addEventListener = WebSocket.prototype.addEventListener;
  WebSocket.prototype.addEventListener = function (this: WebSocket, type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) {
    if (type !== "message" || typeof listener !== "function") return addEventListener.call(this, type, listener, options);
    return addEventListener.call(this, type, (event: Event) => { if (!offline) listener.call(this, event); }, options);
  } as typeof WebSocket.prototype.addEventListener;
};

test.describe("offline editing", () => {
  test("both people edit while one is offline; everything merges on reconnect", async ({ browser, baseURL }) => {
    const a = await newBoard(browser, baseURL!);
    const b = await person(browser, a.url);

    await a.context.setOffline(true);
    await expectStatus(a.page, "offline", 5_000);
    // Other people's cursors and avatars are stale while offline, so they're hidden.
    await expect(a.page.locator(".avatar-stack .avatar")).toHaveCount(0);

    await drawRect(a.page, { x: 500, y: 560 }, { x: 600, y: 640 });
    await drag(b.page, { x: 250, y: 280 }, { x: 250, y: 420 }); // B moves the sticky down 140
    await b.page.mouse.click(EMPTY_SPOT.x, EMPTY_SPOT.y);

    await expect(a.page.locator(".status")).toContainText("1 shape not synced");
    await expectColor(b.page, { x: 550, y: 600 }, BLUE, { present: false, timeout: 1_500 });
    await expectColor(a.page, { x: 200, y: 160 }, STICKY); // A hasn't seen the move

    await a.context.setOffline(false);
    await expectStatus(a.page, "connected");
    await expect(a.page.locator(".status")).not.toContainText("not synced");

    await expectColor(b.page, { x: 550, y: 600 }, BLUE);
    await expectColor(a.page, { x: 200, y: 430 }, STICKY);
    await expectColor(a.page, { x: 200, y: 160 }, STICKY, { present: false });
    await expect(a.page.locator(".avatar-stack .avatar")).toHaveCount(1);
  });

  test("recovers when the socket silently dropped everything sent while offline", async ({ browser, baseURL }) => {
    const b = await newBoard(browser, baseURL!);
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    await context.addInitScript(DROP_FRAMES_WHILE_OFFLINE);
    const a = await context.newPage();
    await a.goto(b.url);
    await expectStatus(a, "connected");

    await a.evaluate(() => (window as unknown as { __setOffline(v: boolean): void }).__setOffline(true));
    await expectStatus(a, "offline", 5_000);
    await drawRect(a, { x: 500, y: 560 }, { x: 600, y: 640 });
    await drag(b.page, { x: 250, y: 280 }, { x: 250, y: 420 });
    await b.page.mouse.click(EMPTY_SPOT.x, EMPTY_SPOT.y);
    await expectColor(b.page, { x: 550, y: 600 }, BLUE, { present: false, timeout: 1_500 });

    await a.evaluate(() => (window as unknown as { __setOffline(v: boolean): void }).__setOffline(false));
    await expectStatus(a, "connected");
    await expectColor(b.page, { x: 550, y: 600 }, BLUE);
    await expectColor(a, { x: 200, y: 430 }, STICKY);
    await expect(a.locator(".status")).not.toContainText("not synced");
  });

  test("a long drag while offline counts as one shape", async ({ browser, baseURL }) => {
    const a = await newBoard(browser, baseURL!);
    await a.context.setOffline(true);
    await expectStatus(a.page, "offline", 5_000);
    await drag(a.page, { x: 250, y: 280 }, { x: 600, y: 500 });
    await expect(a.page.locator(".status")).toContainText("1 shape not synced");
    await drawRect(a.page, { x: 700, y: 120 }, { x: 860, y: 220 });
    await expect(a.page.locator(".status")).toContainText("2 shapes not synced");
  });
});
