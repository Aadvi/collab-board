import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { BLUE, expect, expectColor, newBoard, STICKY_AT, TEAL_AT, test } from "./helpers";

const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  const summary = results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`);
  expect(summary, "accessibility violations").toEqual([]);
}

const announced = (page: Page) => page.getByTestId("announcer");
const canvas = (page: Page) => page.locator("canvas.board-canvas");

test.describe("accessibility", () => {
  test("the board and its dialogs pass automated checks (axe, WCAG 2.2 AA)", async ({ browser, baseURL }) => {
    const { page } = await newBoard(browser, baseURL!);
    await expectNoViolations(page);

    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
    await expectNoViolations(page);
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Export as PNG" }).click();
    await expect(page.getByRole("dialog", { name: "Export as PNG" })).toBeVisible();
    await expectNoViolations(page);
    await page.keyboard.press("Escape");

    await page.click(".identity-button");
    await expectNoViolations(page);
  });

  test("keyboard only: add, find, move, edit and delete shapes", async ({ browser, baseURL }) => {
    const { page } = await newBoard(browser, baseURL!);
    await canvas(page).focus();

    // Pick the rectangle tool and press Enter: a rectangle appears in the middle.
    await page.keyboard.press("r");
    await page.keyboard.press("Enter");
    await expect(announced(page)).toContainText("Rectangle added");
    await expectColor(page, { x: 550, y: 350 }, BLUE);

    // Tab walks the shapes in reading order, announcing each one.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    await expect(announced(page)).toContainText('Sticky note: "Double-click to edit me". 1 of 3.');
    await page.keyboard.press("Tab");
    await expect(announced(page)).toContainText("2 of 3");
    await page.keyboard.press("Tab");
    await expect(announced(page)).toContainText("3 of 3");

    // Arrow keys move the selected shape (Shift: 10 px a step). Holding a key
    // down (repeating keydowns, one keyup) is one undo step.
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(announced(page)).toContainText("1 of 3");
    await page.keyboard.down("Shift");
    for (let i = 0; i < 10; i++) await page.keyboard.down("ArrowDown");
    await page.keyboard.up("ArrowDown");
    await page.keyboard.up("Shift");
    await expectColor(page, { x: STICKY_AT.x, y: STICKY_AT.y + 90 }, [255, 217, 102]);
    await expectColor(page, { x: STICKY_AT.x, y: 160 }, [255, 217, 102], { present: false });
    await page.keyboard.press("ControlOrMeta+z");
    await expect(announced(page)).toContainText("Undone");
    await expectColor(page, { x: STICKY_AT.x, y: 160 }, [255, 217, 102]);

    // Enter edits the note's text in a real text box.
    await canvas(page).focus();
    await page.keyboard.press("Escape"); // start from the top again
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    const editor = page.getByRole("textbox", { name: "Edit text" });
    await expect(editor).toBeFocused();
    await editor.press("ControlOrMeta+a");
    await editor.pressSequentially("Typed with the keyboard");
    await editor.press("Escape");
    await canvas(page).focus();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    await expect(announced(page)).toContainText('Sticky note: "Typed with the keyboard". 1 of 3.');

    // Delete removes it.
    await page.keyboard.press("Delete");
    await expect(announced(page)).toContainText("Sticky note deleted");
  });

  test("Tab leaves the board after the last shape, so keyboard focus is never trapped", async ({ browser, baseURL }) => {
    const { page } = await newBoard(browser, baseURL!);
    await canvas(page).focus();
    await page.keyboard.press("Tab"); // shape 1 of 2
    await page.keyboard.press("Tab"); // shape 2 of 2
    await expect(canvas(page)).toBeFocused();
    await page.keyboard.press("Tab"); // out of the board
    await expect(canvas(page)).not.toBeFocused();
  });

  test("announces people joining and leaving", async ({ browser, baseURL }) => {
    const a = await newBoard(browser, baseURL!);
    const context = await browser.newContext();
    const other = await context.newPage();
    await other.goto(a.url);
    const name = await other.locator(".identity-name").innerText();
    await expect(announced(a.page)).toContainText(`${name} joined`);
    await context.close();
    await expect(announced(a.page)).toContainText(`${name} left`);
  });
});

test.describe("export", () => {
  async function exportPng(page: Page, scale: "1×" | "2×" | "3×") {
    await page.getByRole("button", { name: "Export as PNG" }).click();
    const dialog = page.getByRole("dialog", { name: "Export as PNG" });
    await dialog.getByLabel(scale).check();
    const download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Export" }).click();
    const file = await download;
    const bytes = await readFile((await file.path())!);
    // PNG signature, then the IHDR chunk with width and height.
    expect(bytes.subarray(1, 4).toString()).toBe("PNG");
    return { name: file.suggestedFilename(), width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }

  test("exports the whole board, or just the selection, at the chosen scale", async ({ browser, baseURL }) => {
    const { page } = await newBoard(browser, baseURL!);
    const boardId = page.url().split("/").pop()!;

    // Starter shapes span x 140..610, y 150..400, plus 32 px padding on each side.
    const board = await exportPng(page, "1×");
    expect(board.name).toMatch(new RegExp(`^collab-board-${boardId}-\\d{4}-\\d{2}-\\d{2}\\.png$`));
    expect([board.width, board.height]).toEqual([470 + 64, 250 + 64]);
    await expect(announced(page)).toContainText("Board exported as PNG");

    await page.mouse.click(TEAL_AT.x, TEAL_AT.y); // the 170×170 rectangle
    const selection = await exportPng(page, "2×");
    expect(selection.name).toContain("-selection-");
    expect([selection.width, selection.height]).toEqual([(170 + 64) * 2, (170 + 64) * 2]);
  });
});
