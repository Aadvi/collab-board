import {
  BLUE,
  clickEllipse,
  drag,
  drawRect,
  EMPTY_SPOT,
  expect,
  expectColor,
  newBoard,
  person,
  PINK,
  STICKY,
  STICKY_AT,
  TEAL,
  TEAL_AT,
  test,
} from "./helpers";

test.describe("two people on one board", () => {
  test("a new board opens with the starter shapes", async ({ browser, baseURL }) => {
    const a = await newBoard(browser, baseURL!);
    await expectColor(a.page, STICKY_AT, STICKY);
    await expectColor(a.page, TEAL_AT, TEAL);
  });

  test("shapes drawn by one person appear for the other, both ways", async ({ browser, baseURL }) => {
    const a = await newBoard(browser, baseURL!);
    const b = await person(browser, a.url);

    await drawRect(a.page, { x: 700, y: 120 }, { x: 860, y: 220 });
    await expectColor(b.page, { x: 780, y: 170 }, BLUE);

    await clickEllipse(b.page, { x: 760, y: 450 });
    await expectColor(a.page, { x: 760, y: 450 }, PINK);
  });

  test("moving a shape moves it for everyone", async ({ browser, baseURL }) => {
    const a = await newBoard(browser, baseURL!);
    const b = await person(browser, a.url);

    await drag(b.page, STICKY_AT, { x: STICKY_AT.x, y: STICKY_AT.y + 140 });
    await b.page.mouse.click(EMPTY_SPOT.x, EMPTY_SPOT.y);

    await expectColor(a.page, { x: 200, y: 430 }, STICKY);
    await expectColor(a.page, { x: 200, y: 160 }, STICKY, { present: false });
  });

  test("undo reverts only your own edit", async ({ browser, baseURL }) => {
    const a = await newBoard(browser, baseURL!);
    const b = await person(browser, a.url);

    await drag(a.page, TEAL_AT, { x: TEAL_AT.x + 300, y: TEAL_AT.y + 150 });
    await a.page.mouse.click(EMPTY_SPOT.x, EMPTY_SPOT.y);
    await drawRect(b.page, { x: 700, y: 120 }, { x: 860, y: 220 });
    await expectColor(a.page, { x: 780, y: 170 }, BLUE);

    await a.page.keyboard.press("ControlOrMeta+z");

    for (const p of [a.page, b.page]) {
      await expectColor(p, TEAL_AT, TEAL); // A's move is undone everywhere
      await expectColor(p, { x: 780, y: 170 }, BLUE); // B's rectangle stays
    }
    await expect(b.page.getByRole("button", { name: "Undo" })).toBeEnabled();
  });
});
