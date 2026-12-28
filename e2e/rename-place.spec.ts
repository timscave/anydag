import fs from "node:fs";
import path from "node:path";

import { BOARDS } from "./boards";
import { expect, test, type Page } from "./fixture";

/**
 * Where the rename box opens: over the word, so the word does not move as a person begins to type
 * (#1245). One card of each way the board has of placing a name — `text-align`, a flex box, SVG's
 * `text-anchor`, and a name after a dot.
 */

const BOARD = `\`\`\`sketch {#s x=0 y=0}
box mid "Box" x=0 y=0 w=160 h=96 align=center
box end "Box" x=200 y=0 w=160 h=96 align=right
box start "Box" x=400 y=0 w=160 h=96
circle round "Go" x=0 y=140 w=120 h=120
button press "Go" x=200 y=160 w=160 h=40
sticky pad "Hm" x=400 y=140 w=160 h=96 align=center
\`\`\`

\`\`\`arch {#a x=0 y=360}
service api "A"
group g "G" {
  service in "In"
}
\`\`\`

\`\`\`arch {#e x=0 y=640}
service one "One"
store two "Two"
one --> two "x"
\`\`\`

\`\`\`mindmap {#m x=700 y=0}
Hub
  One
  Two
\`\`\`

\`\`\`chart {#c x=700 y=360}
pie "Share"
slice a "A" 60
slice b "B" 40
\`\`\`
`;

let name = "";
let file = "";
test.beforeEach(({}, info) => {
  name = `e2e-rename-place-${info.testId}`;
  file = path.join(BOARDS, `${name}.board.md`);
  fs.writeFileSync(file, BOARD);
});
test.afterEach(() => fs.rmSync(file, { force: true }));

async function open(page: Page) {
  await page.goto(`/?board=${name}`);
  await page.evaluate(() => localStorage.setItem("dag:library", "0"));
  await page.waitForFunction(() => document.documentElement.dataset.dagReady === "1", null, { timeout: 20_000 });
}

/** The words themselves, not the element they are in: an element can be as wide as its card. */
const wordsOf = (page: Page, sel: string) =>
  page
    .locator(sel)
    .first()
    .evaluate((el) => {
      const text = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
      const range = document.createRange();
      range.selectNodeContents(text ?? el);
      const r = range.getBoundingClientRect();
      return { left: r.left, right: r.right, middle: r.top + r.height / 2 };
    });

const TITLE = (item: string, node: string) => `[data-dag-item="${item}"] [data-dag-node="${node}"] [data-dag-title]`;
/** `press` where the words let a press through to what is under them, as an edge's label does to its line. */
const CASES: { what: string; at: string; side: "left" | "center" | "right"; press?: string }[] = [
  { what: "a centred box", at: TITLE("s", "mid"), side: "center" },
  { what: "a right-aligned box", at: TITLE("s", "end"), side: "right" },
  { what: "a left-aligned box", at: TITLE("s", "start"), side: "left" },
  { what: "a circle", at: TITLE("s", "round"), side: "center" },
  { what: "a button", at: TITLE("s", "press"), side: "center" },
  { what: "a centred sticky", at: TITLE("s", "pad"), side: "center" },
  { what: "a diagram's card", at: TITLE("a", "api"), side: "left" },
  { what: "a group's label, after its dot", at: '[data-dag-group="g"] [data-dag-title]', side: "left" },
  {
    what: "an edge's label",
    at: '[data-dag-item="e"] [data-dag-edge-label]',
    side: "center",
    press: '[data-dag-item="e"] .dag-edge-hit',
  },
  { what: "a topic", at: '[data-dag-item="m"] .dag-topic:not(.dag-topic--root)', side: "center" },
  { what: "a chart's legend", at: '[data-dag-item="c"] .dag-chart__text--legend', side: "left" },
];

for (const zoom of [1, 0.5]) {
  test(`the rename box opens over the word it renames, at zoom ${zoom}`, { tag: "@J-CANVAS" }, async ({ page }) => {
    test.setTimeout(90_000);
    await open(page);
    if (zoom === 1) {
      await page.locator(".dag-viewport").focus();
      await page.keyboard.press("0");
    }
    for (const { what, at, side, press } of CASES) {
      await test.step(what, async () => {
        const word = await wordsOf(page, at);
        await page
          .locator(press ?? at)
          .first()
          .dblclick({ force: true });
        const box = page.locator("input[data-dag-rename-box]");
        await expect(box, what).toBeVisible();
        await expect(box, what).toHaveCSS("text-align", side);
        const b = (await box.boundingBox())!;
        const drift = {
          left: b.x - word.left,
          center: b.x + b.width / 2 - (word.left + word.right) / 2,
          right: b.x + b.width - word.right,
        }[side];
        /* The room beside the words is six units of the board, so never more than that on the screen. */
        expect(Math.abs(drift), `${what}: off by ${drift}`).toBeLessThanOrEqual(side === "center" ? 1.5 : 8);
        await box.press("Escape");
        await expect(box).toHaveCount(0);
        await page.keyboard.press("Escape");
      });
    }
    expect(fs.readFileSync(file, "utf8")).toBe(BOARD);
  });
}
