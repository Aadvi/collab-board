import {
  EMPTY_SPOT,
  expect,
  expectColor,
  failOnPageErrors,
  expectStatus,
  newBoard,
  ownColor,
  person,
  STICKY_AT,
  TEAL_AT,
  test,
} from "./helpers";

test.describe("presence", () => {
  test("live cursor, selection and typing outline appear in the other person's colour", async ({ browser, baseURL }) => {
    const a = await newBoard(browser, baseURL!);
    const b = await person(browser, a.url);
    await expect(a.page.locator(".avatar-stack .avatar")).toHaveCount(1);
    await expect(b.page.locator(".avatar-stack .avatar")).toHaveCount(1);
    const color = await ownColor(a.page);

    // The cursor arrow is drawn just below and right of the pointer.
    await a.page.mouse.move(700, 560);
    await a.page.mouse.move(705, 565);
    await expectColor(b.page, { x: 707, y: 572 }, color, { r: 3 });

    await a.page.mouse.move(300, 580);
    await expectColor(b.page, { x: 302, y: 587 }, color, { r: 3 });
    await expectColor(b.page, { x: 707, y: 572 }, color, { r: 3, present: false });

    // Selection outline and name tag.
    await a.page.mouse.click(TEAL_AT.x, TEAL_AT.y);
    await expectColor(b.page, { x: 433, y: 315 }, color, { r: 2 });
    await expectColor(b.page, { x: 445, y: 212 }, color, { r: 4 });

    // Typing in the sticky shows a solid outline.
    await a.page.mouse.dblclick(STICKY_AT.x, STICKY_AT.y - 30);
    await expectColor(b.page, { x: 133, y: 225 }, color, { r: 2 });

    await a.page.keyboard.press("Escape");
    await a.page.mouse.click(EMPTY_SPOT.x, EMPTY_SPOT.y);
    await expectColor(b.page, { x: 433, y: 315 }, color, { r: 2, present: false });
    await expectColor(b.page, { x: 133, y: 225 }, color, { r: 2, present: false });

    // Presence is never part of the undo history.
    await expect(b.page.getByRole("button", { name: "Undo" })).toBeDisabled();
  });

  test("the cursor disappears when the pointer leaves the canvas", async ({ browser, baseURL }) => {
    const a = await newBoard(browser, baseURL!);
    const b = await person(browser, a.url);
    const color = await ownColor(a.page);

    await a.page.mouse.move(600, 400);
    await a.page.mouse.move(602, 402);
    await expectColor(b.page, { x: 604, y: 409 }, color, { r: 3 });
    await a.page.locator("canvas.board-canvas").dispatchEvent("pointerleave");
    await expectColor(b.page, { x: 604, y: 409 }, color, { r: 3, present: false });
  });

  test("renaming shows the new name to others and is remembered after a reload", async ({ browser, baseURL }) => {
    const a = await newBoard(browser, baseURL!);
    const b = await person(browser, a.url);

    await a.page.click(".identity-button");
    await a.page.fill(".identity-editor input:not([type])", "Ada");
    await a.page.locator(".swatch").nth(6).click();
    await a.page.click(".identity-editor button[type=submit]");

    await expect(a.page.locator(".identity-name")).toHaveText("Ada");
    await expect(b.page.locator(".avatar-stack .avatar").first()).toHaveAttribute("title", "Ada");

    await a.page.reload();
    await expectStatus(a.page, "connected");
    await expect(a.page.locator(".identity-name")).toHaveText("Ada");
  });

  test("ten people: four avatars plus a count, and people leaving are removed", async ({ browser, baseURL }) => {
    const a = await newBoard(browser, baseURL!);
    const b = await person(browser, a.url);
    const others = [];
    for (let i = 0; i < 8; i++) others.push(await person(browser, a.url));

    await expect(b.page.locator(".avatar-stack .avatar")).toHaveCount(5); // 4 avatars + "+5"
    await expect(b.page.locator(".avatar-more")).toHaveText("+5");

    await a.context.close();
    await expect(b.page.locator(".avatar-more")).toHaveText("+4");
  });

  test("two tabs in the same browser get different names; a chosen name carries to new tabs", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const open = async (url: string) => {
      const page = await context.newPage();
      failOnPageErrors(page);
      await page.goto(url);
      await expectStatus(page, "connected");
      return page;
    };
    const a = await open(`${baseURL}/`);
    const b = await open(a.url());
    const nameA = await a.locator(".identity-name").innerText();
    const nameB = await b.locator(".identity-name").innerText();
    expect(nameA).not.toBe(nameB);

    await a.reload();
    await expectStatus(a, "connected");
    await expect(a.locator(".identity-name")).toHaveText(nameA);

    await a.click(".identity-button");
    await a.fill(".identity-editor input:not([type])", "Grace");
    await a.click(".identity-editor button[type=submit]");
    const c = await open(a.url());
    await expect(c.locator(".identity-name")).toHaveText("Grace");
    await expect(b.locator(".identity-name")).toHaveText(nameB);
  });

  test("a duplicated tab (same saved identity) renames itself, and the original keeps its name", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ viewport: { width: 1100, height: 700 } });
    const a = await context.newPage();
    failOnPageErrors(a);
    await a.goto(`${baseURL}/`);
    await expectStatus(a, "connected");
    const saved = await a.evaluate(() => sessionStorage.getItem("collab-board:tab-identity"));

    // A duplicated tab starts with a copy of the original tab's sessionStorage.
    const b = await context.newPage();
    failOnPageErrors(b);
    await b.goto(`${baseURL}/favicon.ico`);
    await b.evaluate((value) => sessionStorage.setItem("collab-board:tab-identity", value!), saved);
    await b.goto(a.url());
    await expectStatus(b, "connected");

    const nameA = JSON.parse(saved!).name as string;
    await expect(a.locator(".identity-name")).toHaveText(nameA);
    await expect(b.locator(".identity-name")).not.toHaveText(nameA);
    const nameB = await b.locator(".identity-name").innerText();
    await expect(a.locator(".avatar-stack .avatar").first()).toHaveAttribute("title", nameB);
  });
});
