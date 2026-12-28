import fs from "node:fs";
import path from "node:path";

import { BOARDS } from "./boards";
import { expect, test, type Page } from "./fixture";

/** The box an `md` card's text is typed in, against the card it covers (#1246). */

const BOARD = `\`\`\`md {#one x=0 y=0}
New note
\`\`\`

\`\`\`md {#list x=0 y=200}
- apples
- pears
\`\`\`

\`\`\`md {#grid x=0 y=400}
| a | b |
|---|---|
| 1 | 2 |
\`\`\`
`;

let name = "";
let file = "";
test.beforeEach(({}, info) => {
  name = `e2e-card-text-${info.testId}`;
  file = path.join(BOARDS, `${name}.board.md`);
  fs.writeFileSync(file, BOARD);
});
test.afterEach(() => fs.rmSync(file, { force: true }));

const read = () => fs.readFileSync(file, "utf8");
const boxOf = (page: Page, id: string) => page.locator(`[data-dag-card-text="${id}"]`);
const heightOf = async (page: Page, sel: string) => (await page.locator(sel).boundingBox())!.height;

/** Open the board at zoom 1, so a pixel is a unit of the board, and then one card's text. */
async function openText(page: Page, id: string) {
  await page.goto(`/?board=${name}`);
  await page.evaluate(() => localStorage.setItem("dag:library", "0"));
  await page.waitForFunction(() => document.documentElement.dataset.dagReady === "1", null, { timeout: 20_000 });
  await page.locator(".dag-viewport").focus();
  await page.keyboard.press("0");
  await expect(page.locator(".dag-viewport")).toHaveAttribute("data-zoom", "1");
  await page.locator(`[data-dag-item="${id}"]`).dblclick();
  await expect(boxOf(page, id).locator('[contenteditable="true"]').first()).toBeFocused({ timeout: 15_000 });
}

test("a one-line card is typed in at its own height, clear of the handles under it", { tag: "@J-CANVAS" }, async ({ page }) => {
  await openText(page, "one");
  const card = await heightOf(page, '[data-dag-item="one"] .dag-item__body');
  expect(Math.abs((await heightOf(page, '[data-dag-card-text="one"]')) - card)).toBeLessThanOrEqual(2);

  /* A press on the foot of the bottom handle reaches the handle and not the box. */
  const handle = page.locator('[data-dag-item="one"] [data-dag-handle="s"]');
  const h = (await handle.boundingBox())!;
  const under = await page.evaluate(
    ([x, y]) => document.elementFromPoint(x!, y!)?.getAttribute("data-dag-handle"),
    [h.x + h.width / 2, h.y + h.height * 0.75],
  );
  expect(under).toBe("s");

  /* A card taller than its text shows the box under the editor: one colour, not two. */
  const colour = (sel: string) =>
    boxOf(page, "one")
      .locator(sel)
      .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await boxOf(page, "one").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(await colour(".bn-editor"));

  /* It still grows with what is typed. */
  await page.keyboard.press("Enter");
  await page.keyboard.type("and a second line");
  await expect.poll(() => heightOf(page, '[data-dag-card-text="one"]')).toBeGreaterThan(card + 15);
  await expect.poll(read).toContain("New note\n\nand a second line\n");
});

test("a card that ends in a list has no empty strip under it", { tag: "@J-CANVAS" }, async ({ page }) => {
  await openText(page, "list");
  await expect(boxOf(page, "list").locator(".bn-trailing-block")).toBeHidden();
  const card = await heightOf(page, '[data-dag-item="list"] .dag-item__body');
  expect(await heightOf(page, '[data-dag-card-text="list"]')).toBeLessThan(card + 10);
});

test("a card that ends in a table can still be written on below it", { tag: "@J-CANVAS" }, async ({ page }) => {
  await openText(page, "grid");
  await boxOf(page, "grid").locator(".bn-trailing-block").click();
  await page.keyboard.type("Below the table");
  await expect.poll(read).toContain("| 1 | 2 |\n\nBelow the table\n");
  await expect(boxOf(page, "grid").locator(".bn-trailing-block")).toBeHidden();
});
