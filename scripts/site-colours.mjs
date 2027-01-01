#!/usr/bin/env node
/**
 * **The landing page's colours, read from the themes** (#259, decision L5.0).
 *
 * The page used to carry a palette copied by hand, and it drifted: its accent was `#2f6bf0`, which no
 * theme has (finding 8 of `docs/design-refresh/landing/01-audit/AUDIT.md`). Now this script writes the
 * roles the page uses from `themes/paper/theme.json` and `themes/paper-dark/theme.json` into one marked
 * block of `site/styles.css`, and the two `theme-color` tags of `site/index.html`.
 *
 *   node scripts/site-colours.mjs           write the block and the tags (`npm run site:colours`)
 *   node scripts/site-colours.mjs --check   fail when either differs from the themes (`check:site-colours`)
 *
 * The check also fails on a colour typed anywhere else in `site/styles.css`: outside the block, a
 * colour is a `var(--…)` or a `color-mix()` of them.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The theme roles the page reads, and the variable each becomes. */
export const ROLES = [
  ["paper", "--paper"],
  ["paper100", "--paper-100"],
  ["card", "--card"],
  ["ink", "--ink"],
  ["slate", "--slate"],
  ["outline", "--outline"],
  ["accent", "--accent"],
  ["shadow", "--shadow"],
];

export const BEGIN = "/* BEGIN site-colours — written by scripts/site-colours.mjs from themes/paper and themes/paper-dark. */";
export const END = "/* END site-colours */";

const DARK_SELECTORS = ['@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"])', ':root[data-theme="dark"]'];

const vars = (color, indent) => ROLES.map(([role, name]) => `${indent}${name}: ${color[role]};`).join("\n");

/** The block, markers included, from the two themes' `color` objects. */
export function colourBlock(light, dark) {
  for (const [role] of ROLES) {
    for (const [name, color] of [
      ["paper", light],
      ["paper-dark", dark],
    ]) {
      if (typeof color[role] !== "string") throw new Error(`site-colours: themes/${name} has no color.${role}`);
    }
  }
  return [
    BEGIN,
    "/* Edit the themes, not these lines: `npm run site:colours` writes them and `check:site-colours` holds them. */",
    ":root {",
    "  color-scheme: light;",
    vars(light, "  "),
    "}",
    `${DARK_SELECTORS[0]} {`,
    "    color-scheme: dark;",
    vars(dark, "    "),
    "  }",
    "}",
    `${DARK_SELECTORS[1]} {`,
    "  color-scheme: dark;",
    vars(dark, "  "),
    "}",
    END,
  ].join("\n");
}

function bounds(css) {
  const start = css.indexOf(BEGIN);
  const end = css.indexOf(END);
  if (start < 0 || end < start) throw new Error("site-colours: site/styles.css has no BEGIN … END site-colours block");
  return [start, end + END.length];
}

/** The stylesheet with its block replaced. */
export function spliceBlock(css, block) {
  const [start, end] = bounds(css);
  return css.slice(0, start) + block + css.slice(end);
}

const META = /(<meta name="theme-color" media="\(prefers-color-scheme: (light|dark)\)" content=")([^"]*)(")/g;

/** The page with its two `theme-color` tags set to each theme's ground. */
export function spliceMeta(html, light, dark) {
  return html.replace(META, (_m, head, scheme, _old, tail) => head + (scheme === "dark" ? dark.paper : light.paper) + tail);
}

const COLOUR = [
  /#[0-9a-f]{3,8}\b/i,
  /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i,
  /\b(?:white|black|red|green|blue|gray|grey|silver|yellow|orange|purple|pink|navy|teal)\b/i,
];

/** Every colour typed outside the block, as `line N: declaration`. Comments and the block are blanked first. */
export function strayColours(css) {
  let text = css;
  try {
    const [start, end] = bounds(css);
    text = css.slice(0, start) + css.slice(start, end).replace(/[^\n]/g, " ") + css.slice(end);
  } catch {
    /* No block: everything is outside it. */
  }
  text = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const found = [];
  let offset = 0;
  for (const part of text.split(/([;{}])/)) {
    const colon = part.indexOf(":");
    const value = colon < 0 ? "" : part.slice(colon + 1).replace(/url\([^)]*\)/g, "");
    /* A selector ends at `{`, so `a:hover` reaches here as its own part: a pseudo-class names no colour. */
    if (colon >= 0 && COLOUR.some((re) => re.test(value))) {
      const line = text.slice(0, offset + part.search(/\S/)).split("\n").length;
      found.push(`line ${line}: ${part.trim().replace(/\s+/g, " ")}`);
    }
    offset += part.length;
  }
  return found;
}

/** What is wrong with the page's colours, or an empty list. */
export function problems({ css, html, light, dark }) {
  const out = [];
  const want = colourBlock(light, dark);
  const [start, end] = bounds(css);
  const have = css.slice(start, end);
  if (have !== want) {
    const wantLines = want.split("\n");
    const haveLines = have.split("\n");
    const first = wantLines.findIndex((l, i) => l !== haveLines[i]);
    out.push(
      `site/styles.css: the site-colours block differs from the themes (first at "${(haveLines[first] ?? "").trim()}", want "${(wantLines[first] ?? "").trim()}")`,
    );
  }
  for (const stray of strayColours(css)) out.push(`site/styles.css: a colour outside the site-colours block, ${stray}`);
  if (spliceMeta(html, light, dark) !== html) out.push("site/index.html: a theme-color tag is not its theme's paper");
  if ([...html.matchAll(META)].length !== 2) out.push("site/index.html: want two theme-color tags, light and dark");
  return out;
}

function main() {
  const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
  const light = JSON.parse(read("themes/paper/theme.json")).color;
  const dark = JSON.parse(read("themes/paper-dark/theme.json")).color;
  const css = read("site/styles.css");
  const html = read("site/index.html");

  if (process.argv.includes("--check")) {
    const found = problems({ css, html, light, dark });
    if (found.length) {
      for (const line of found) console.error(line);
      console.error("\nRun `npm run site:colours` to write the themes' values; never edit a theme to make this pass.");
      process.exit(1);
    }
    console.log(`site colours: ${ROLES.length} roles in two themes match.`);
    return;
  }
  fs.writeFileSync(path.join(root, "site/styles.css"), spliceBlock(css, colourBlock(light, dark)));
  fs.writeFileSync(path.join(root, "site/index.html"), spliceMeta(html, light, dark));
  console.log("wrote the site-colours block of site/styles.css and the theme-color tags of site/index.html");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
