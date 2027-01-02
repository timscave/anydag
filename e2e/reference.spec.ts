import fs from "node:fs";
import path from "node:path";

import { BOARDS } from "./boards";
import { expect, test } from "./fixture";

/* The reference boards, inside whichever account the suite signed in as. */
const DIR = path.join(BOARDS, "reference");
const boards = fs
  .readdirSync(DIR)
  .filter((f) => f.endsWith(".board.md"))
  .map((f) => `reference/${f.replace(".board.md", "")}`);

/**
 * **What each theme draws.** Paper draws all sixteen: it is the default, the smoke tier's and the one a
 * board is written in. The others draw the boards that can show what differs in them, so a diagram is
 * still photographed in every theme, and a board added to the directory is drawn in Paper alone until it
 * is named here.
 *
 * - **Paper Dark** has Paper's fonts and metrics to the last value (`theme.json`), so it differs
 *   in colour alone. Nine boards draw every colour a diagram wears: a hued card with its icon tile, rows
 *   with their key pills and the crow's foot (`erd`), the class box and its four markers, the swimlane
 *   with its done, wait and stop states and the danger edge (`workflow`), the state card with its quiet
 *   edge and its muted node (`state`), the C4 boxes and the system boundary (`c4`), every sketch shape
 *   and control, the charts, and the sequence's lifelines and fragment. The groups are there in both
 *   levels (`architecture`), and the dashed, labelled and ported edges.
 * - **Neutral Dark** is the same nine: Neutral's metrics and font are the light Neutral's.
 * - **Neutral** is the one theme whose sizes differ: its font is `system-ui`, and its tile, group,
 *   header, row, edge and radius metrics are its own. It draws those nine and the four that lay a diagram
 *   out on their own, which measure the font themselves (`gitgraph`, `mindmap`, `timeline`) or route
 *   edges by its corner radius (`crossings`), so every layout and every metric Neutral overrides is read
 *   on a board.
 *
 * Not drawn outside Paper: `activity` (the fork and join bars), `components`, `usecase`. They wear the
 * same tokens as a board that is drawn: the card, the outline, the ink, the hues and their tints.
 */
const NEUTRAL_DARK = ["architecture", "c4", "chart", "class", "erd", "sequence", "sketch", "state", "workflow"];
const DRAWN: Record<string, string[] | "all"> = {
  paper: "all",
  "paper-dark": NEUTRAL_DARK,
  "neutral-dark": NEUTRAL_DARK,
  neutral: [...NEUTRAL_DARK, "crossings", "gitgraph", "mindmap", "timeline"].sort(),
};
for (const [theme, names] of Object.entries(DRAWN))
  for (const name of names === "all" ? [] : names)
    if (!boards.includes(`reference/${name}`)) throw new Error(`reference.spec.ts: ${theme} names ${name}, which is no board`);

/* **`crossings` is held to a count of pixels.** What it is for is a dozen hops, each a few dozen pixels
   of hairline (#1216), and the suite's one per cent of a picture is more than all of them together: the
   hops could go and the picture would still pass. */
const FEW = new Map([["reference/crossings", 100]]);

/* **The smoke tier's share.** One board per way of laying a diagram out — ELK's layered
   graph (`architecture`, `erd`), swimlanes (`workflow`), the five layouts of our own (`sequence`,
   `timeline`, `gitgraph`, `sketch`, `chart`) and the mind map's tree — under the default theme, and
   the dark theme once. The rest run in the full suite. */
const SMOKE = new Set([
  "paper reference/architecture",
  "paper reference/erd",
  "paper reference/workflow",
  "paper reference/sequence",
  "paper reference/timeline",
  "paper reference/gitgraph",
  "paper reference/sketch",
  "paper reference/chart",
  "paper reference/mindmap",
  "paper reference/crossings",
  "paper-dark reference/architecture",
]);

for (const [theme, names] of Object.entries(DRAWN)) {
  for (const board of boards.filter((b) => names === "all" || names.includes(b.replace("reference/", "")))) {
    test(`${board} · ${theme}`, SMOKE.has(`${theme} ${board}`) ? { tag: "@smoke" } : {}, async ({ page }) => {
      const problems: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error" || msg.type() === "warning") problems.push(msg.text());
      });
      page.on("pageerror", (e) => problems.push(String(e)));

      await page.goto(`/?board=${encodeURIComponent(board)}&theme=${theme}&snapshot=1`);
      await page.waitForFunction(() => document.documentElement.dataset.dagReady === "1", null, {
        timeout: 20_000,
      });
      await page.evaluate(() => document.fonts.ready);

      /* Nothing broken anywhere: a board that fails to parse still renders, so a screenshot alone
         would happily pass on a broken diagram. A diagram that cannot be drawn is a grey
         placeholder carrying `data-dag-error` now, not the red `.dag-error` card this used to look
         for — asking only for the card would pass on a broken board by matching nothing. */
      await expect(page.locator(".dag-error, [data-dag-error], [data-dag-stale]")).toHaveCount(0);

      /* The size assertion and the token audit both report here. */
      expect(problems, `console output on ${board}`).toEqual([]);

      /* **The baselines are the Docker image's, and only the image's.** They are taken and compared
         in `mcr.microsoft.com/playwright:v<version>-noble` (`npm run e2e:docker`, and CI runs the
         same image), because the same page rasterises differently in another Chromium build and
         with other system fonts — and the `neutral` theme *is* `system-ui`, so its cards are
         measured, and its whole layout sized, by whatever the machine has installed: a GitHub
         runner's came out 2.3% smaller than a laptop's. A host run (`npm run e2e:local`) sets
         `ANYDAG_NO_SNAPSHOTS` and compares no pixels; everything above this line still runs there —
         the board still has to become ready, draw no error card and leave the console silent,
         which is where the dev size assertion reports. */
      if (!process.env.ANYDAG_NO_SNAPSHOTS) {
        await expect(page.locator(".dag-layer")).toHaveScreenshot(`${board.replace("/", "-")}-${theme}.png`, {
          maxDiffPixels: FEW.get(board),
        });
      }
    });
  }
}
