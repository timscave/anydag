import fs from "node:fs";
import path from "node:path";

import { BOARDS, findIn } from "./boards";
import { expect, test, type Page } from "./fixture";
import { clickOnHover } from "./hover";
import { openSidebar } from "./sidebar";
import { suiteVault } from "./vault";

/**
 * Documents in tabs across the top of the page (#264): a middle click, Ctrl/⌘ and a click, or a
 * row's *Open in a new tab* opens one; the strip switches, closes and makes a Home tab; and the
 * window's Back and Forward walk across the tabs, as a browser's do inside one tab.
 *
 * Every file lives in a folder of this check's own, cleaned up by name (`history.spec.ts`).
 */

let folder = "";
const board = (title: string, id: string): string =>
  `---\ntitle: ${title}\n---\n\n\`\`\`md {#${id} x=0 y=0 w=320}\n${title}\n\`\`\`\n`;

test.beforeEach(async ({ page }, info) => {
  folder = `e2e-doctabs-${info.testId.toLowerCase().replace(/[^a-z0-9]+/g, "")}`;
  fs.mkdirSync(path.join(BOARDS, folder), { recursive: true });
  for (const id of ["a", "b", "c"]) fs.writeFileSync(path.join(BOARDS, folder, `${id}.board.md`), board(id.toUpperCase(), id));
  fs.writeFileSync(path.join(BOARDS, folder, "idea.note.md"), "---\ntitle: Idea\n---\n# Idea\n\nStart.\n");
  const vault = await suiteVault(page.request);
  await expect
    .poll(
      async () => {
        const body = (await (await page.request.get("/__board/list", { params: { vault } })).json()) as {
          boards: string[];
          notes: string[];
        };
        return ["a", "b", "c"].every((n) => body.boards.includes(name(n))) && body.notes.includes(name("idea"));
      },
      { timeout: 10_000 },
    )
    .toBe(true);
});
test.afterEach(() => {
  if (folder) fs.rmSync(path.join(BOARDS, folder), { recursive: true, force: true });
  folder = "";
});

const name = (file: string) => `${folder}/${file}`;
const item = (page: Page, id: string) => page.locator(`[data-dag-item="${id}"]`);
const here = (page: Page) => new URL(page.url()).searchParams.get("board");
const fileRow = (page: Page, file: string) => page.locator(`[data-dag-sidebar-file="${name(file)}"]`);
const strip = (page: Page) => page.locator("[data-dag-doctabs]");
const tabs = (page: Page) => page.locator("[data-dag-doctab]");
const front = (page: Page) => page.locator('[data-dag-doctab][aria-selected="true"]');
const tabNamed = (page: Page, label: string) => tabs(page).filter({ hasText: label });

async function openA(page: Page): Promise<void> {
  await page.goto(`/?board=${name("a")}`);
  await expect(item(page, "a")).toBeVisible({ timeout: 10_000 });
  await openSidebar(page);
  await expect(fileRow(page, "b")).toHaveCount(1, { timeout: 10_000 });
}

test("one document is one tab, with no close; a middle click on a row opens a tab behind, and its tab brings it forward", async ({
  page,
}) => {
  await openA(page);
  /* The strip is drawn from one tab (#667): nothing moves when the second opens. */
  await expect(strip(page)).toBeVisible();
  await expect(tabs(page)).toHaveText(["A"]);
  await expect(page.locator("[data-dag-doctab-close]")).toHaveCount(0);
  const top = (await page.locator(".dag-docs__page:not([data-dag-docs-away]) .dag-viewport").boundingBox())!.y;

  await fileRow(page, "b").click({ button: "middle" });
  await expect(tabs(page)).toHaveCount(2);
  await expect(front(page)).toHaveText("A");
  expect((await page.locator(".dag-docs__page:not([data-dag-docs-away]) .dag-viewport").boundingBox())!.y).toBe(top);
  /* Behind: the window is still on A, and B is not drawn. */
  expect(here(page)).toBe(name("a"));
  await expect(item(page, "a")).toBeVisible();

  await tabNamed(page, "B").click();
  await expect(item(page, "b")).toBeVisible({ timeout: 10_000 });
  await expect(front(page)).toHaveText("B");
  expect(here(page)).toBe(name("b"));

  /* Back is the window's: to A, in A's tab; Forward to B again. */
  await page.goBack();
  await expect(item(page, "a")).toBeVisible({ timeout: 10_000 });
  await expect(front(page)).toHaveText("A");
  await page.goForward();
  await expect(item(page, "b")).toBeVisible({ timeout: 10_000 });
  await expect(front(page)).toHaveText("B");
});

test("closing the tab in front shows its neighbour, and the last one left cannot be closed", async ({ page }) => {
  await openA(page);
  await fileRow(page, "b").click({ button: "middle" });
  await tabNamed(page, "B").click();
  await expect(item(page, "b")).toBeVisible({ timeout: 10_000 });

  await page.locator(`[data-dag-doctab-close]`).nth(1).click();
  await expect(item(page, "a")).toBeVisible({ timeout: 10_000 });
  expect(here(page)).toBe(name("a"));
  await expect(tabs(page)).toHaveCount(1);
  await expect(page.locator("[data-dag-doctab-close]")).toHaveCount(0);

  /* A middle click on a tab closes it, as in a browser — and one in the background leaves the page alone. */
  await fileRow(page, "c").click({ button: "middle" });
  await expect(tabs(page)).toHaveCount(2);
  await tabNamed(page, "C").click({ button: "middle" });
  await expect(tabs(page)).toHaveText(["A"]);
  expect(here(page)).toBe(name("a"));
});

test("Ctrl/⌘ and a click on a find-and-run row opens it behind, and with Shift as well in front", async ({ page }) => {
  await openA(page);
  const mod = process.platform === "darwin" ? "Meta" : "Control";

  await findIn(page, name("b"));
  await page.locator(`[data-dag-find-file="${name("b")}"]`).click({ modifiers: [mod] });
  await expect(tabs(page)).toHaveCount(2);
  await expect(front(page)).toHaveText("A");
  expect(here(page)).toBe(name("a"));

  await findIn(page, name("c"));
  await page.locator(`[data-dag-find-file="${name("c")}"]`).click({ modifiers: [mod, "Shift"] });
  await expect(tabs(page)).toHaveCount(3);
  await expect(item(page, "c")).toBeVisible({ timeout: 10_000 });
  await expect(front(page)).toHaveText("C");
  /* The new tab goes next to the one it came from. */
  await expect(tabs(page)).toHaveText(["A", "C", "B"]);
});

test("a row's Open in a new tab, and a document already in a tab is not opened twice", async ({ page }) => {
  await openA(page);
  await clickOnHover(page, `[data-dag-sidebar-file="${name("idea")}"]`, `[data-dag-sidebar-more="${name("idea")}"]`);
  await page.locator('[data-dag-sidebar-menu-item="open-tab"]').click();
  await expect(tabs(page)).toHaveCount(2);
  await expect(page.locator('[data-dag-doctab-kind="note"]')).toHaveText("Idea");
  await expect(front(page)).toHaveText("A");

  /* A plain click on the note's row goes to the tab holding it, rather than opening it in A's. */
  await fileRow(page, "idea").click();
  await expect(tabs(page)).toHaveCount(2);
  await expect(front(page)).toHaveText("Idea");
  expect(new URL(page.url()).searchParams.get("note")).toBe(name("idea"));
  expect(here(page)).toBeNull();
});

test("the strip’s + opens Home in front, next to its tab, and a document opened from it stays there", async ({ page }) => {
  await openA(page);
  await fileRow(page, "b").click({ button: "middle" });
  await page.locator("[data-dag-doctab-new]").click();
  await expect(tabs(page)).toHaveCount(3);
  await expect(front(page)).toHaveText("Home");
  expect(here(page)).toBeNull();

  await fileRow(page, "c").click();
  await expect(item(page, "c")).toBeVisible({ timeout: 10_000 });
  await expect(tabs(page)).toHaveText(["A", "C", "B"]);
  await expect(front(page)).toHaveText("C");
});

/*
 * The tab in front is joined to its page (#1260): the row's line stops at it and goes on past it. Read
 * from the pixels, because every computed style was right while the line was there: the tab did hang over
 * it, and the scroller round the tabs cut that pixel off.
 */
for (const theme of ["paper", "paper-dark", "neutral", "neutral-dark"]) {
  test(`no line runs under the tab in front, and it stays on both sides of it · ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/?theme=${theme}&board=${name("a")}`);
    await expect(item(page, "a")).toBeVisible({ timeout: 10_000 });
    await openSidebar(page);
    for (const file of ["b", "c", "idea"]) await fileRow(page, file).click({ button: "middle" });
    await expect(tabs(page)).toHaveCount(4);
    await tabNamed(page, "B").click();
    await expect(front(page)).toContainText("B");

    const check = async () => {
      await page.mouse.move(640, 600);
      const { paper, outline, row, seen, tab } = await page.evaluate(() => {
        const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const probe = document.createElement("span");
        document.body.append(probe);
        const colour = (token: string) => {
          probe.style.color = `var(--dag-color-${token})`;
          return getComputedStyle(probe).color;
        };
        const tab = box('[data-dag-doctab][aria-selected="true"]');
        const seen = box(".dag-doctabs__scroll");
        const row = box(".dag-windowrow");
        const colours = { paper: colour("paper"), outline: colour("outline") };
        probe.remove();
        return {
          ...colours,
          row: { left: row.left, right: row.right, bottom: row.bottom },
          seen: { left: seen.left, right: seen.right },
          tab: { left: tab.left, right: tab.right },
        };
      });
      /* The row's last line of pixels, decoded by the page itself. */
      const clip = { x: 0, y: Math.round(row.bottom) - 1, width: page.viewportSize()!.width, height: 1 };
      const shot = (await page.screenshot({ clip, scale: "css" })).toString("base64");
      const line = await page.evaluate(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = 1;
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        const { data: px } = context.getImageData(0, 0, image.width, 1);
        return Array.from({ length: image.width }, (_, x) => `rgb(${px[x * 4]}, ${px[x * 4 + 1]}, ${px[x * 4 + 2]})`);
      }, shot);
      const from = Math.max(tab.left, seen.left);
      const to = Math.min(tab.right, seen.right);
      expect(to - from).toBeGreaterThan(20);
      /* A pixel in from each edge, where the tab's own border is. */
      expect(new Set(line.slice(Math.ceil(from) + 2, Math.floor(to) - 2))).toEqual(new Set([paper]));
      expect(new Set(line.slice(Math.ceil(row.left) + 1, Math.floor(from) - 1))).toEqual(new Set([outline]));
      expect(new Set(line.slice(Math.ceil(to) + 1, Math.floor(row.right) - 1))).toEqual(new Set([outline]));
    };
    await check();

    /* With more tabs than room, and the tab in front scrolled half out of the strip. */
    await page.setViewportSize({ width: 800, height: 800 });
    const scroller = page.locator(".dag-doctabs__scroll");
    await expect.poll(() => scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(30);
    await check();
    await scroller.evaluate((el) => {
      const tab = el.querySelector('[aria-selected="true"]')!.getBoundingClientRect();
      el.scrollLeft += tab.left + tab.width / 2 - el.getBoundingClientRect().left;
    });
    await check();
  });
}

test("a strip with more tabs than room has no scrollbar, and the wheel moves it along", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 800 });
  await openA(page);
  for (const file of ["b", "c", "idea"]) await fileRow(page, file).click({ button: "middle" });
  await expect(tabs(page)).toHaveCount(4);
  const scroller = page.locator(".dag-doctabs__scroll");
  const left = () => scroller.evaluate((el) => el.scrollLeft);
  await expect.poll(() => scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(30);
  /* The suite's browser draws no scrollbars, so the height one would take cannot be measured here. */
  await expect(scroller).toHaveCSS("scrollbar-width", "none");
  await expect.poll(left).toBe(0);
  await front(page).hover();
  await page.mouse.wheel(0, 200);
  await expect.poll(left).toBeGreaterThan(30);
  await page.mouse.wheel(0, -200);
  await expect.poll(left).toBe(0);
});
