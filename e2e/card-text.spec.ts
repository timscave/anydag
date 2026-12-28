import fs from "node:fs";
import path from "node:path";

import { BOARDS } from "./boards";
import { exportAs } from "./export";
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

for (const level of [1, 2, 3, 4, 5, 6]) {
  test(`a card that starts with a level-${level} heading is typed in at its own height and size`, { tag: "@J-CANVAS" }, async ({
    page,
  }) => {
    const TITLED = `\`\`\`md {#one x=0 y=0}\n${"#".repeat(level)} A title\n\`\`\`\n`;
    fs.writeFileSync(file, TITLED);
    await openText(page, "one");
    const size = (sel: string) => page.locator(sel).evaluate((el) => getComputedStyle(el).fontSize);
    expect(await size(`[data-dag-card-text="one"] h${level}`)).toBe(await size(`[data-dag-item="one"] .dag-md h${level}`));
    const card = await heightOf(page, '[data-dag-item="one"] .dag-item__body');
    expect(Math.abs((await heightOf(page, '[data-dag-card-text="one"]')) - card)).toBeLessThanOrEqual(2);
    expect(read()).toBe(TITLED);
  });
}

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

/* ----------------------------------------------------------------------- where the text stands (#1247) */

/** The first words of a card, or of the box open over it: their left, right and middle on the screen. */
const wordsAt = (page: Page, sel: string) =>
  page
    .locator(sel)
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      return { left: r.left, right: r.right, x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });

for (const word of ["md", "note"]) {
  test(`a ${word} card is aligned from its bar, and reads the same while it is edited`, { tag: "@J-CANVAS" }, async ({
    page,
  }) => {
    const ALIGNED = `\`\`\`${word} {#one x=0 y=0 w=400}\nNew note\n\`\`\`\n`;
    fs.writeFileSync(file, ALIGNED);
    await openText(page, "one");
    await page.keyboard.press("Escape");
    await expect(boxOf(page, "one")).toHaveCount(0);
    const to = (side: string) => page.locator(`[data-dag-selbar-align="${side}"]`);
    await expect(to("left")).toHaveAttribute("aria-pressed", "true");

    for (const side of ["center", "right", "left"] as const) {
      await to(side).click();
      const written = ALIGNED.replace("w=400", `w=400 align=${side}`);
      await expect.poll(read).toBe(written);
      await expect(page.locator('[data-dag-item="one"] .dag-md')).toHaveCSS(
        "text-align",
        side === "left" ? /^(left|start)$/ : side,
      );
      const drawn = await wordsAt(page, '[data-dag-item="one"] .dag-md p');
      const card = (await page.locator('[data-dag-item="one"] .dag-item__body').boundingBox())!;
      if (side === "center") expect(Math.abs(drawn.x - (card.x + card.width / 2))).toBeLessThan(1.5);

      await page.locator('[data-dag-item="one"]').dblclick();
      await expect(boxOf(page, "one").locator('[contenteditable="true"]').first()).toBeFocused({ timeout: 15_000 });
      const typed = await wordsAt(page, '[data-dag-card-text="one"] .bn-inline-content');
      /* The box keeps six units clear of its own edge, which a plain card does not. */
      expect(Math.abs(typed.x - drawn.x), side).toBeLessThanOrEqual(side === "center" ? 1.5 : 7);
      expect(Math.abs(typed.y - drawn.y), side).toBeLessThanOrEqual(2);
      await page.keyboard.press("Escape");
      await expect(boxOf(page, "one")).toHaveCount(0);
      expect(read()).toBe(written);
    }

    await page.locator(".dag-viewport").focus();
    for (const side of [" align=right", " align=center", ""]) {
      await page.keyboard.press("Control+z");
      await expect.poll(read).toBe(ALIGNED.replace("w=400", `w=400${side}`));
    }
  });
}

test("typing in a centred card writes words and no alignment, and a table in it stays on the left", { tag: "@J-CANVAS" }, async ({
  page,
}) => {
  const body = "Hello\n\n- one\n- three words here\n\n| a | b |\n|---|---|\n| 1 | 2 |";
  fs.writeFileSync(file, `\`\`\`md {#one x=0 y=0 w=400 align=center}\n${body}\n\`\`\`\n`);
  await openText(page, "one");
  await expect(boxOf(page, "one").locator("td, th").first()).toHaveCSS("text-align", /left|start/);
  await boxOf(page, "one").getByText("Hello", { exact: true }).click();
  await page.keyboard.press("Home");
  await page.keyboard.type("Oh. ");
  await expect.poll(read).toBe(`\`\`\`md {#one x=0 y=0 w=400 align=center}\nOh. ${body}\n\`\`\`\n`);
  await page.keyboard.press("Escape");

  const md = page.locator('[data-dag-item="one"] .dag-md');
  await expect(md.locator("td").first()).toHaveCSS("text-align", "left");
  await expect(md.locator("ul")).toHaveCSS("list-style-position", "inside");
  const [download] = await Promise.all([page.waitForEvent("download"), exportAs(page, "svg")]);
  const svg = fs.readFileSync((await download.path())!, "utf8");
  expect(svg).toMatch(/text-align:\s*center/);
});
