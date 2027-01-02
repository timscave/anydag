#!/usr/bin/env node
/**
 * What does a change need from the browser suite? One answer, asked by two callers:
 *
 *   - `.github/workflows/e2e.yml` — whether a pull request or a push needs the suite at all (a
 *     change to nothing but prose must still get a green `e2e` check, without paying for a browser),
 *     and which tests a pull request's shards run;
 *   - `.githooks/pre-push`, with `ANYDAG_PREPUSH_E2E=1` — the same selection before a push leaves the
 *     machine.
 *
 *     node scripts/e2e-plan.mjs --base origin/develop --head <sha>      # prints JSON
 *     node scripts/e2e-plan.mjs --head <sha> --head <sha> --field run   # `--head` may repeat; one field
 *     node scripts/e2e-plan.mjs --files a.ts,b.md                       # classify a list, no git
 *
 * **The rule.** Every changed path is one of six kinds, and a specs run is the union of what the
 * kinds ask for:
 *
 *   ignore   prose, CI config, unit tests, the desktop shell, scripts that only check things — the
 *            browser suite cannot tell the difference, so nothing runs for them alone
 *   app      anything else (`src/`, `server/`, `plugins/`, `cli/`, `vite.config.ts`, …, and any path
 *            this list has not heard of — the safe side): the `@smoke` tier, which touches every
 *            surface
 *   pixels   what changes how a board is drawn (`boards/`, `icons/`, `public/`, `themes/`, and the
 *            drawing layers of `src/`): also `reference.spec.ts`, the boards' screenshots, because the
 *            smoke tier holds only ten of them, and `surfaces.spec.ts`, since a theme or a stylesheet
 *            moves the chrome's pixels too
 *   chrome   the app around the diagram (`src/ui/`, `src/settings/`): the smoke tier and
 *            `surfaces.spec.ts`, every top-level surface in light and dark (#528)
 *   sync     the sync server (api/) and its client: also `sync.spec.ts`
 *   harness  the way the suite is run (`playwright.config.ts`, the lockfile, `scripts/e2e-*`): the
 *            smoke tier, to prove the suite still runs
 *
 * and a change *inside* `e2e/` runs the specs it touches — a spec itself, or any helper a spec
 * imports, which Playwright's own `--only-changed` traces through the import graph. That is why the
 * specs that import `e2e/keys.ts` run when it changes, and why a change to `src/` alone is *not*
 * traced to specs: they drive a browser, and `--only-changed` cannot follow a page.
 *
 * **Without Playwright** (`ANYDAG_E2E_PLAN_TRACE=0`: CI's `plan` job has no `node_modules`; #1269) a
 * changed spec is still named by its path, so a change to specs alone is planned from their names,
 * and a selection of nothing but a few of them (`small`, up to three) is one shard's work. **A changed
 * helper names no spec and cannot be traced, so it is the whole suite** — as is `e2e/global-setup.ts`
 * always, being every spec's starting point. The plan is therefore never smaller than the one the
 * shards make with Playwright: the number of shards is speed, and no test is skipped for it.
 *
 * **And the journeys a change reaches** (#828). `scripts/journeys.mjs` maps paths to the QA
 * baseline's journeys, and each journey names its specs: a change to `src/table/` also runs
 * `tables.spec.ts` and the failure-state matrix, J-TABLES'. A path that map does not know reaches every
 * journey, so it runs the whole suite. The same answer names the `qa/` tests the change reaches
 * (`qa`, all of them or a list), which CI's `unit` job hands the unit suite as `QA_SELECT`, and says
 * whether it reaches the api server's tests (`api`, `all` or `none`: `API_SELECT`, #1274).
 *
 * **Two things a journey's specs are not, whole.** The failure-state matrix, `failure-states.spec.ts`,
 * names each test by its journey, so a change that reaches J-NOTES runs `failure-states\.spec\.ts.*\bJ-NOTES\b`
 * and not the file (#1273) — the whole file only for a change to the spec, to a helper it imports, to a
 * journey with no tests of its own in it, or to every journey. And `doctabs-memory.spec.ts`, a guard of
 * a resource limit that moves slowly, is left out by `grepInvert` (`--grep-invert`, even of a
 * whole-suite selection) unless `src/ui/tabs/`, the spec or a helper it imports changed (#1278):
 * `SLOW` in `scripts/journeys.mjs`. The nightly, a release and a push to `release/**` run both in full.
 *
 * The answer is a single `--grep` regular expression (`@smoke|reference\.spec\.ts|…`), because
 * Playwright ANDs a file argument with `--grep`, and a union has to be one expression.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

import { globRe, reachesApi, select, SLOW } from "./journeys.mjs";

/* Order matters: the first rule that matches a path decides its kind. */
const RULES = [
  [/^e2e\/[^/]+-snapshots\//, "snapshot"],
  [/^e2e\//, "spec"],
  [/^(playwright\.config\.ts|package(-lock)?\.json|scripts\/e2e-[^/]+|\.github\/workflows\/e2e\.yml)$/, "harness"],
  [/^(api\/|server\/sync\/)/, "sync"],
  [/^boards\//, "pixels"],
  [/^(icons\/|public\/|themes\/|index\.html$)/, "pixels"],
  [/^src\/(render|layout|theme|styles|dsl|quality|view|board)\//, "pixels"],
  [/^src\/(ui|settings)\//, "chrome"],
  /* Prose. Under `boards/` a `.md` is a fixture the suite draws, and was caught above. */
  [/\.md$/, "ignore"],
  [/^(docs|\.github|\.githooks|\.claude|test|skills|desktop)\//, "ignore"],
  [
    /^scripts\/(check-[^/]+|checks\.sh|gate\.sh|hooks\.mjs|parity\.mjs|openapi\.mjs|stamp\.mjs|icons\/.*|api-demo\.sh|lib\/change\.mjs|complexity-baseline\.json)$/,
    "ignore",
  ],
  [
    /^(LICENSE[^/]*|CODEOWNERS|\.gitignore|\.gitattributes|\.editorconfig|biome\.jsonc?|\.jscpd\.json|renovate\.json|VERSION)$/,
    "ignore",
  ],
];

/** The kind of one repository-relative path. */
export function kindOf(file) {
  for (const [re, kind] of RULES) if (re.test(file)) return kind;
  return "app";
}

/** What the kinds ask for by themselves: the smoke tier, and the specs a kind or a baseline names. */
function asked(kinds) {
  const has = (k) => kinds.has(k);
  const smoke = has("app") || has("pixels") || has("chrome") || has("sync") || has("harness");
  const specs = new Set();
  if (has("pixels")) specs.add("reference.spec.ts");
  if (has("pixels") || has("chrome")) specs.add("surfaces.spec.ts");
  if (has("sync")) specs.add("sync.spec.ts");
  for (const f of kinds.get("snapshot") ?? []) {
    const m = /^e2e\/([^/]+\.spec\.ts)-snapshots\//.exec(f);
    if (m) specs.add(m[1]);
  }
  return { smoke, specs };
}

/** The test titles of a spec whose tests name their journey first, as a `--grep` alternative. */
const titledGrep = (spec, id) => `${spec.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}.*\\b${id}\\b`;

/** A spec file's name, as a `--grep` alternative. */
const specGrep = (spec) => spec.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

/** What only the whole suite's starting point is: `global-setup.ts` is imported by the config alone, and reaches every spec. */
const STARTS_EVERY_SPEC = /^e2e\/global-[^/]+\.ts$/;

/**
 * The specs the change asks for, and whether that is the whole suite: the kinds' own, the reached
 * journeys' (a path the journey map does not know is every journey), and the specs a change under
 * `e2e/` reaches.
 *
 * A spec that changed is named by its path, whether or not Playwright can be asked (CI's plan job
 * cannot: #1269). **A helper that changed names no spec**, so it is a change to every spec that
 * imports it, which only Playwright's `--only-changed` can say: asked, its answer is the specs; not
 * asked, or answering nothing, it is the whole suite, as is `global-setup.ts`, which only the config
 * imports and which is every spec's starting point. So a plan made without Playwright is never
 * smaller than the one the shards make with it: the one it cannot make, it makes whole.
 *
 * `whole` is the spec files that run entire; `titled` the journeys' own tests in a spec of
 * `TITLED` (#1273), when nothing asks for the file entire.
 */
function specsFor(kinds, reach, tracedSpecs) {
  const { smoke, specs } = asked(kinds);
  const titled = new Map();
  if (reach.specs === "all") return { smoke, specs, titled, all: true, named: new Set() };
  for (const s of reach.whole) specs.add(s);
  for (const [s, ids] of Object.entries(reach.titled)) titled.set(s, ids);
  const e2eSide = kinds.get("spec") ?? [];
  const named = new Set(e2eSide.filter((f) => /\.spec\.ts$/.test(f)).map((f) => f.replace(/^.*\//, "")));
  for (const s of named) specs.add(s);
  const helpers = e2eSide.filter((f) => !/\.spec\.ts$/.test(f));
  let all = helpers.some((f) => STARTS_EVERY_SPEC.test(f));
  if (!all && e2eSide.length > 0) {
    const traced = tracedSpecs(e2eSide);
    if (traced === null) all = helpers.length > 0;
    else {
      for (const s of traced) {
        const name = s.replace(/^.*\//, "");
        specs.add(name);
        named.add(name);
      }
      all = helpers.length > 0 && traced.length === 0;
    }
  }
  for (const s of specs) titled.delete(s);
  return { smoke, specs, titled, all, named };
}

/**
 * The specs of `SLOW` this change leaves out: those it does not touch, by its own path, by a path of
 * theirs, or by a helper they import (`named` holds the specs the change names or traces).
 */
function leftOut(files, named) {
  return Object.entries(SLOW)
    .filter(([spec, globs]) => !named.has(spec) && !files.some((f) => globs.some((g) => globRe(g).test(f))))
    .map(([spec]) => spec);
}

/** The sentence a run prints for its plan. */
function sayWhy(kinds, reach, { run, all, smoke, specs, titled, out }) {
  const why = [...kinds].map(([k, fs]) => `${fs.length} ${k}`).join(", ") || "no changes";
  const whole = reach.unknown.length ? `the whole suite (${reach.unknown.join(", ")}: every journey)` : "the whole suite";
  const part = [...titled].map(([s, ids]) => `${s} for ${ids.join(", ")}`);
  const asks = all ? [whole] : [smoke ? "the @smoke tier" : "", ...[...specs].sort(), ...part].filter(Boolean);
  const journeys = reach.journeys === "all" ? "every journey" : reach.journeys.join(", ") || "no journey";
  const left = out.length ? `, without ${out.join(", ")}` : "";
  return run ? `${why} → ${asks.join(" + ")}${left}; ${journeys}` : `${why} → nothing the browser suite could see; ${journeys}`;
}

/** The most specs a selection of nothing else may hold and still be one shard's work. */
const SMALL = 3;

/**
 * @param {string[]} files   changed paths, relative to the repository root
 * @param {(string[]) => string[] | null} [tracedSpecs]  the spec files Playwright's `--only-changed`
 *        names, given the changed `e2e/` paths (`null`: it could not be asked); only asked when
 *        something under `e2e/` changed
 * @param {(f: string) => boolean} [exists]  whether a journey's `qa/` test is there to run
 *        (`scripts/journeys.mjs`'s `select`; the default asks the disk)
 */
export function plan(files, tracedSpecs = () => [], exists = undefined) {
  const kinds = new Map();
  for (const f of files) kinds.set(kindOf(f), [...(kinds.get(kindOf(f)) ?? []), f]);
  /* The journeys the change reaches, from what the browser suite can see. */
  const reach = select(
    files.filter((f) => kindOf(f) !== "ignore"),
    exists,
  );
  const { smoke, specs, titled, all, named } = specsFor(kinds, reach, tracedSpecs);
  const run = smoke || specs.size > 0 || titled.size > 0 || all;
  /* What a pull request leaves out, if the run is any (#1278): not in `specs`, and inverted from a whole suite. */
  const out = run ? leftOut(files, named) : [];
  for (const s of out) specs.delete(s);

  const parts = [];
  if (smoke) parts.push("@smoke");
  for (const s of [...specs].sort()) parts.push(specGrep(s));
  for (const [s, ids] of [...titled].sort()) for (const id of ids) parts.push(titledGrep(s, id));
  /* A selection that is only a few named specs is a shard's work. `smoke`, a title and a whole suite are not counted. */
  const small = run && !all && !smoke && titled.size === 0 && specs.size > 0 && specs.size <= SMALL;
  return {
    run,
    grep: run && !all ? parts.join("|") : null,
    grepInvert: out.length ? out.map(specGrep).join("|") : null,
    small,
    kinds: Object.fromEntries([...kinds].map(([k, fs]) => [k, fs.length])),
    journeys: reach.journeys,
    qa: reach.qa,
    api: reach.api === "all" || files.some(reachesApi) ? "all" : "none",
    why: sayWhy(kinds, reach, { run, all, smoke, specs, titled, out }),
  };
}

/**
 * The changed paths without the specs that are gone, and their baselines. A deleted spec has nothing
 * left to run, and a `--grep` of its name alone selects no test, which Playwright fails on.
 */
export function stillThere(files, exists = (f) => fs.existsSync(f)) {
  return files.filter((f) => {
    const spec = /^(e2e\/[^/]+\.spec\.ts)(-snapshots\/|$)/.exec(f);
    return !spec || exists(spec[1]);
  });
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function ref(name) {
  try {
    git("rev-parse", "--verify", "--quiet", `${name}^{commit}`);
    return name;
  } catch {
    return null;
  }
}

/**
 * `--only-changed`'s spec files, from Playwright itself — or `null`, which is *could not ask*, and
 * makes a changed helper the whole suite (`specsFor`).
 */
function tracedFromPlaywright(base) {
  return () => {
    /* `ANYDAG_E2E_PLAN_TRACE=0`: do not ask (CI's plan job has no `node_modules`, and only wants
       to know which tests run, and how many shards they want). */
    if (process.env.ANYDAG_E2E_PLAN_TRACE === "0") return null;
    try {
      const out = execFileSync("npx", ["playwright", "test", `--only-changed=${base}`, "--list", "--reporter=json"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        maxBuffer: 64 * 1024 * 1024,
      });
      const json = JSON.parse(out.slice(out.indexOf("{")));
      const files = new Set();
      const walk = (s) => {
        for (const sp of s.specs ?? []) files.add(sp.file);
        for (const c of s.suites ?? []) walk(c);
      };
      for (const s of json.suites ?? []) walk(s);
      return [...files];
    } catch {
      /* Could not ask: the specs the changed paths name are run whatever is answered here, and a
         helper that changed is the whole suite. */
      return null;
    }
  };
}

function main(argv) {
  const args = (name) => argv.flatMap((a, i) => (a === name ? [argv[i + 1]] : []));
  const arg = (name) => args(name)[0];
  const field = arg("--field");
  /* A list is printed comma-separated, and an empty one as `none`: `--field qa` is `all`, `none` or
     the tests, which is what `QA_SELECT` takes. */
  const show = (v) => (Array.isArray(v) ? v.join(",") || "none" : String(v ?? ""));
  const out = (answer) => console.log(field ? show(answer[field]) : JSON.stringify(answer));
  const explicit = arg("--files");
  let files;
  let base = arg("--base");
  if (explicit !== undefined) {
    files = explicit.split(",").filter(Boolean);
  } else {
    const heads = args("--head");
    base = (base && ref(base)) || ref("origin/develop") || ref("origin/main");
    if (!base) {
      out({
        run: true,
        grep: null,
        grepInvert: null,
        small: false,
        kinds: {},
        journeys: "all",
        qa: "all",
        api: "all",
        why: "no origin/develop or origin/main to compare with → the whole suite",
      });
      return;
    }
    files = [
      ...new Set(
        (heads.length ? heads : ["HEAD"]).flatMap((h) =>
          git("diff", "--name-only", `${base}...${h}`).split("\n").filter(Boolean),
        ),
      ),
    ];
  }
  out(plan(stillThere(files), tracedFromPlaywright(base ?? "HEAD")));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
