import fs from "node:fs";
import path from "node:path";

import { BOARDS } from "./boards";
import { expect, test, type Page } from "./fixture";

/**
 * `[[wikilinks]]`: drawn and followed by name in the read view and the
 * editor, counted as backlinks, and never rewritten — the file says what it said.
 */

let stem = "";
let problems: string[] = [];
const target = () => `${stem} Target`;
const source = () => `${stem} Source`;
const fileOf = (name: string) => path.join(BOARDS, `${name}.md`);
const BODY = () => `# Source\n\nSee [[${target()}|the target]] and [[Nowhere ${stem}]].\n\nThe second paragraph.\n`;

test.beforeEach(({ page }, info) => {
  stem = `e2e wiki ${info.testId.slice(-8)}${info.repeatEachIndex}`;
  fs.writeFileSync(fileOf(target()), "# Target\n\nThe target.\n");
  fs.writeFileSync(fileOf(source()), BODY());
  problems = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") problems.push(msg.text());
  });
  page.on("pageerror", (e) => problems.push(String(e)));
});

test.afterEach(() => {
  for (const n of [target(), source()]) fs.rmSync(fileOf(n), { force: true });
  expect(problems, "console output").toEqual([]);
});

async function open(page: Page, name: string, view = false) {
  await page.goto(`/?note=${encodeURIComponent(name)}${view ? "&view=1" : ""}`);
  await page.waitForFunction(() => document.documentElement.dataset.dagReady === "1", null, { timeout: 20_000 });
}

test("the read view draws a wikilink with its own words and follows it by name", async ({ page }) => {
  await open(page, source(), true);
  const link = page.locator(`[data-dag-wiki-target="${target()}"]`);
  await expect(link).toHaveText("the target");
  await expect(link).toHaveAttribute("href", /ref=[0-9a-z]{10}/);
  await expect(page.locator(`[data-dag-wiki-target="Nowhere ${stem}"]`)).toHaveClass(/dag-ref--missing/);
  await link.click();
  await expect(page.getByText("The target.")).toBeVisible();
  /* And the target, opened to be worked on, counts the source among what links to it. */
  await open(page, target());
  await expect(page.locator("[data-dag-backlinks]")).toHaveAttribute("data-dag-backlinks", "1");
});

test("the read view and a snapshot draw a ![[wikilink]] as the embed it is, and ask for no asset", async ({ page }) => {
  fs.writeFileSync(fileOf(source()), `# Source\n\nEmbedded:\n\n![[${target()}]]\n`);
  await open(page, source(), true);
  const embed = page.locator('[data-dag-embed-kind="note"]');
  await expect(embed).toHaveCount(1);
  await expect(embed).toContainText("The target.");
  /* The snapshot draws the same file the same way — and the console check in `afterEach` is what
     finds the 403 a `wiki:` src used to ask the asset route for (#396). */
  await page.goto(`/?note=${encodeURIComponent(source())}&snapshot=1`);
  await page.waitForFunction(() => document.documentElement.dataset.dagReady === "1", null, { timeout: 20_000 });
  await expect(page.locator('[data-dag-embed-kind="note"]')).toContainText("The target.");
});

test("the editor draws it as a reference and writes it back as it was written", async ({ page }) => {
  await open(page, source());
  await expect(page.locator(`[data-dag-note-editor] [data-dag-wiki-target="${target()}"]`)).toHaveText("the target");
  await page.locator(".bn-block-content", { hasText: "The second paragraph." }).first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Typed.");
  const read = () => fs.readFileSync(fileOf(source()), "utf8");
  await expect.poll(read, { timeout: 5_000 }).toContain("The second paragraph. Typed.");
  expect(read()).toContain(`See [[${target()}|the target]] and [[Nowhere ${stem}]].`);
  expect(read()).not.toContain("dag:");
});

test("a click on a wikilink in the editor follows it without loading the page, and Back returns", async ({ page }) => {
  await open(page, source());
  /* A mark on the window outlives a move inside the app, and no page load (#420). */
  await page.evaluate(() => void ((window as unknown as { __kept?: boolean }).__kept = true));
  const kept = () => page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept === true);
  await page.locator(`[data-dag-note-editor] [data-dag-wiki-target="${target()}"]`).click();
  await expect(page.locator("[data-dag-note-editor]")).toContainText("The target.");
  expect(await kept(), "the page was not loaded again").toBe(true);
  await page.goBack();
  await expect(page.locator("[data-dag-note-editor]")).toContainText("The second paragraph.");
  expect(await kept(), "nor on the way back").toBe(true);
});

test("a wikilink to a note nobody has written goes to the page that makes it, and is a live link after", async ({ page }) => {
  const folder = `${stem} later`;
  const later = `${folder}/Later Note`;
  try {
    fs.writeFileSync(fileOf(source()), `# Source\n\nSee [[${later}]] and [[${stem}.pdf]].\n`);
    /* The read view links there too, and a link to a file that is no note still goes nowhere. */
    await open(page, source(), true);
    const link = page.locator(`[data-dag-wiki-target="${later}"]`);
    await expect(link).toHaveClass(/dag-ref--missing/);
    await expect(link).toHaveAttribute("href", /note=/);
    await expect(page.locator(`[data-dag-wiki-target="${stem}.pdf"]`)).toHaveClass(/dag-ref--missing/);
    await expect(page.locator(`[data-dag-wiki-target="${stem}.pdf"]`)).not.toHaveAttribute("href", /./);

    await open(page, source());
    await expect(link).toHaveClass(/dag-ref--missing/);
    await link.click();
    const create = page.locator('[data-dag-file-problem-act="create"]');
    await expect(create).toBeVisible();
    expect(fs.existsSync(fileOf(later)), "following the link writes nothing").toBe(false);
    await create.click();
    await expect(page.locator("[data-dag-note-editor]")).toBeVisible();
    expect(fs.existsSync(fileOf(later)), "made in the folder the link names").toBe(true);

    await page.goBack();
    await expect(link).not.toHaveClass(/dag-ref--missing/, { timeout: 15_000 });
    await expect(link).toHaveAttribute("href", /ref=[0-9a-z]{10}/);
    /* The note that was not there, asked for: the browser's own line for a 404. */
    problems = problems.filter((p) => !p.includes("404"));
  } finally {
    fs.rmSync(path.join(BOARDS, folder), { recursive: true, force: true });
  }
});
