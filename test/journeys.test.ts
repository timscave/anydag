import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  API_PATHS,
  baseline,
  coverage,
  EVERYWHERE,
  globRe,
  JOURNEYS,
  reachOf,
  reachesApi,
  rulesCoverage,
  select,
  SLOW,
  smokeCoverage,
  TITLED,
  unmapped,
  workflowIds,
  // @ts-expect-error — a plain `.mjs` with no types, as every script beside it
} from "../scripts/journeys.mjs";

/**
 * **The journey map** (#828, `scripts/journeys.mjs`): what a change reaches decides which specs and
 * `qa/` tests a pull request and the merge queue run. Its mistakes are quiet in one direction — a
 * test that runs for nobody — so the coverage check holds it to `qa/workflows.md`, every e2e spec
 * and every `qa/` test, and the rules below hold its safe side: a path it does not know reaches
 * every journey.
 */
describe("the coverage check", () => {
  it("finds the map covering every journey, every e2e spec and every qa/ test", () => {
    expect(coverage()).toEqual([]);
  });

  describe("on a tree of its own", () => {
    let root = "";
    afterEach(() => {
      if (root) fs.rmSync(root, { recursive: true, force: true });
      root = "";
    });

    const tree = (files: Record<string, string>) => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), "journeys-"));
      for (const [f, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
        fs.writeFileSync(path.join(root, f), text);
      }
      return root;
    };
    const workflows = "| ID | Journey |\n|---|---|\n| J-ONE | one |\n";
    const map = { "J-ONE": { paths: ["src/one/**"], specs: ["one.spec.ts"], qa: ["qa/one.test.ts"], bar: {} } };

    it("passes a tree the map covers", () => {
      tree({ "qa/workflows.md": workflows, "e2e/one.spec.ts": "", "qa/one.test.ts": "", "src/one/a.ts": "" });
      expect(coverage(root, map)).toEqual([]);
    });

    it("fails on a qa/ test that maps to no journey", () => {
      tree({
        "qa/workflows.md": workflows,
        "e2e/one.spec.ts": "",
        "qa/one.test.ts": "",
        "qa/props/orphan.test.ts": "",
        "src/one/a.ts": "",
      });
      expect(coverage(root, map)).toEqual(["qa/props/orphan.test.ts belongs to no journey"]);
    });

    it("fails on a spec of no journey, a journey of no map, a stale name and a glob that matches nothing", () => {
      tree({
        "qa/workflows.md": `${workflows}| J-TWO | two |\n`,
        "e2e/one.spec.ts": "",
        "e2e/stray.spec.ts": "",
        "src/elsewhere.ts": "",
      });
      expect(coverage(root, map)).toEqual([
        "J-TWO is a journey in qa/workflows.md and not in the map",
        "e2e/stray.spec.ts belongs to no journey",
        "J-ONE names qa/one.test.ts, which does not exist",
        "J-ONE's path src/one/** matches no file",
        "src/elsewhere.ts is on no journey's paths and not in EVERYWHERE: map it to the journeys it reaches, or list it there with the reason it reaches all of them",
      ]);
    });

    it("refuses a bar entry that is neither a pass nor an exception's issue", () => {
      tree({ "qa/workflows.md": workflows, "e2e/one.spec.ts": "", "qa/one.test.ts": "", "src/one/a.ts": "" });
      const bad = { "J-ONE": { ...map["J-ONE"], bar: { B1: true, B3: 912, B7: true, B5: "yes" } } };
      expect(coverage(root, bad)).toEqual([
        "J-ONE's bar names B7, which is not a check of The bar",
        'J-ONE\'s B5 is "yes": true, or the issue that holds its exception',
      ]);
    });
  });

  it("finds every file of src/, server/, plugins/ and cli/ on a journey or in EVERYWHERE (#1272)", () => {
    expect(coverage().filter((p: string) => p.includes("EVERYWHERE"))).toEqual([]);
  });

  it("names the files the map does not know, and only those", () => {
    const map = { "J-ONE": { paths: ["src/one/**"], specs: [], qa: [], bar: {} } };
    expect(
      unmapped(
        ["src/one/a.ts", "src/two/b.ts", "server/vault.ts", "server/new.ts", "docs/x.md", "e2e/x.spec.ts", "src/x.d.ts"],
        map,
      ),
    ).toEqual([
      expect.stringMatching(/^src\/two\/b\.ts is on no journey's paths and not in EVERYWHERE/),
      expect.stringMatching(/^server\/new\.ts is on no journey's paths and not in EVERYWHERE/),
    ]);
  });

  it("holds TITLED, SLOW, API_PATHS and EVERYWHERE to the tree", () => {
    expect(rulesCoverage()).toEqual([]);
  });

  describe("the rules' check, on a tree of its own", () => {
    let root = "";
    afterEach(() => {
      if (root) fs.rmSync(root, { recursive: true, force: true });
      root = "";
    });
    const tree = (files: Record<string, string>) => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), "journeys-rules-"));
      for (const [f, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
        fs.writeFileSync(path.join(root, f), text);
      }
      return root;
    };

    it("fails a journey named in TITLED that the spec has no test of, and one that does not list the spec", () => {
      /* A name with no test under it would run nothing for that journey: the selection would skip it silently. */
      const map = Object.fromEntries((Object.entries(JOURNEYS) as [string, object][]).map(([id, j]) => [id, { ...j }]));
      const spec = 'const COLUMNS = [{ journey: "J-CANVAS", name: "a" }];';
      tree({ "e2e/failure-states.spec.ts": spec, "e2e/doctabs-memory.spec.ts": "" });
      const problems = rulesCoverage(root, map);
      expect(problems).toContain("TITLED names J-NOTES for e2e/failure-states.spec.ts, which has no test of that journey");
      expect(problems).not.toContain("TITLED names J-CANVAS for e2e/failure-states.spec.ts, which has no test of that journey");
      map["J-TABLES"] = { ...map["J-TABLES"], specs: ["tables.spec.ts"] };
      expect(rulesCoverage(root, map)).toContain(
        "TITLED names J-TABLES for e2e/failure-states.spec.ts, and J-TABLES does not list that spec",
      );
    });

    it("fails a SLOW spec that is not there, and one that no journey lists", () => {
      tree({ "src/ui/tabs/a.ts": "" });
      expect(rulesCoverage(root, JOURNEYS)).toContain("SLOW names e2e/doctabs-memory.spec.ts, which does not exist");
      tree({ "src/ui/tabs/a.ts": "", "e2e/doctabs-memory.spec.ts": "" });
      expect(rulesCoverage(root, {})).toContain("SLOW names e2e/doctabs-memory.spec.ts, which no journey lists");
    });
  });

  it("finds every phase-1 journey with a @smoke test tagged with its id (B1 of the bar)", () => {
    expect(smokeCoverage()).toEqual([]);
  });

  describe("the @smoke check, on a tree of its own", () => {
    let root = "";
    afterEach(() => {
      if (root) fs.rmSync(root, { recursive: true, force: true });
      root = "";
    });
    const specs = (files: Record<string, string>) => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), "journeys-smoke-"));
      fs.mkdirSync(path.join(root, "e2e"));
      for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(root, "e2e", f), text);
      return root;
    };
    const map = {
      "J-ONE": { specs: ["one.spec.ts"], bar: { B1: true } },
      "J-TWO": { specs: ["two.spec.ts"], bar: {} },
      "J-SYNC": { phase: 2, specs: ["sync.spec.ts"], bar: {} },
    };

    it("passes a journey whose spec tags a smoke test with its id, and ignores phase 2", () => {
      specs({
        "one.spec.ts": 'test("a", { tag: ["@smoke", "@J-ONE"] }, async () => {});',
        "two.spec.ts": 'test("b", { tag: ["@smoke", "@J-TWO"] }, async () => {});',
      });
      expect(smokeCoverage(root, { ...map, "J-TWO": { ...map["J-TWO"], bar: { B1: true } } })).toEqual([]);
    });

    it("fails on a tag without @smoke, a tag in a spec the journey does not name, an unknown journey and a stale bar", () => {
      specs({
        "one.spec.ts": 'test("a", { tag: ["@J-ONE"] }, async () => {});',
        "two.spec.ts": 'test("b", { tag: ["@smoke", "@J-ONE", "@J-NOPE"] }, async () => {});',
      });
      expect(smokeCoverage(root, map)).toEqual([
        "e2e/two.spec.ts tags @J-ONE, and J-ONE does not name that spec",
        "e2e/two.spec.ts tags @J-NOPE, which is not a journey in the map",
        "J-ONE has no @smoke test tagged @J-ONE",
        "J-ONE's bar says B1: true and no @smoke test is tagged @J-ONE",
        "J-TWO has no @smoke test tagged @J-TWO",
      ]);
    });

    it("wants B1 in the bar of a journey that has its test", () => {
      specs({
        "one.spec.ts": 'test("a", { tag: ["@smoke", "@J-ONE"] }, async () => {});',
        "two.spec.ts": 'test("b", { tag: ["@smoke", "@J-TWO"] }, async () => {});',
      });
      expect(smokeCoverage(root, map)).toEqual(["J-TWO has a @smoke test, so its bar says B1: true"]);
    });
  });

  it("reads the journey ids from the tables of qa/workflows.md", () => {
    expect(workflowIds("| J-A | x |\n| ID | y |\n| J-B | z |\n| J-A | again |\nJ-C in prose\n")).toEqual(["J-A", "J-B"]);
  });
});

describe("what a path reaches", () => {
  it.each([
    ["src/ui/table/Grid.tsx", ["J-TABLES"]],
    ["src/table/ops.ts", ["J-TABLES"]],
    ["src/note/series.ts", ["J-NOTES", "J-EVENTS"]],
    ["src/ui/TaskBoard.tsx", ["J-TASKS"]],
    ["server/routes/turn.ts", ["J-CONVERT"]],
    ["api/server/app.ts", ["J-SYNC"]],
  ])("%s reaches %j", (file, ids) => {
    expect(reachOf(file).journeys).toEqual(ids);
  });

  it.each([
    "server/routes/docs.ts",
    "server/vault.ts",
    "src/ui/Toast.tsx",
    "some/path/nobody/has/heard/of.ts",
    "package-lock.json",
    "src/App.tsx",
  ])("%s, unknown to the map or under everything, reaches every journey", (file) => {
    expect(reachOf(file).journeys).toBe("all");
  });

  it("says why a file reaches all, and tells a listed file from one the map does not know", () => {
    expect(reachOf("server/app.ts").why).toMatch(/^everything stands on it: .*local server's spine/);
    expect(reachOf("src/ui/Toast.tsx").why).toMatch(/^everything stands on it: .*primitives/);
    expect(reachOf("some/path/nobody/has/heard/of.ts").why).toBe("unknown to the map");
    expect(reachOf("src/ui/NewFancyThing.tsx")).toEqual({ journeys: "all", why: "unknown to the map" });
    expect(unmapped(["src/ui/NewFancyThing.tsx"])).toHaveLength(1);
  });

  it("gives every entry of EVERYWHERE a reason and a file", () => {
    for (const e of EVERYWHERE) {
      expect(e.why.length).toBeGreaterThan(10);
      expect(e.files.length).toBeGreaterThan(0);
    }
  });

  it.each([
    ["src/ui/NewMenu.tsx", ["J-CANVAS", "J-EVENTS", "J-FILES", "J-LOCK", "J-NOTES", "J-SHELL", "J-TABLES", "J-TASKS"]],
    [
      "src/ui/SidebarTools.tsx",
      ["J-CANVAS", "J-EVENTS", "J-FILES", "J-LOCK", "J-NOTES", "J-SEARCH", "J-SHELL", "J-TABLES", "J-TASKS"],
    ],
    ["src/ui/making.tsx", ["J-CANVAS", "J-EVENTS", "J-FILES", "J-LOCK", "J-NOTES", "J-SHELL", "J-TABLES", "J-TASKS"]],
    ["src/ui/density.ts", ["J-SETTINGS", "J-SHELL", "J-TASKS"]],
    ["src/ui/menuCard.ts", ["J-SHELL", "J-TASKS"]],
    ["src/ui/clipboard.ts", ["J-CANVAS", "J-DIAGRAM", "J-EVENTS", "J-NOTES", "J-SETTINGS", "J-SHELL"]],
    ["src/ui/FolderMark.tsx", ["J-SHELL"]],
    ["src/ui/notify.ts", ["J-EVENTS", "J-SETTINGS"]],
    ["src/ui/markPaths.ts", ["J-SHELL"]],
  ])("%s reaches %j and not every journey (#1272)", (file, ids) => {
    expect([...reachOf(file).journeys].sort()).toEqual(ids);
  });

  it("runs neither the whole suite nor every api test for a change to src/ui/NewMenu.tsx alone", () => {
    const s = select(["src/ui/NewMenu.tsx"], () => true);
    expect(s.journeys).not.toBe("all");
    expect(s.specs).not.toBe("all");
    expect(s.unknown).toEqual([]);
    expect(s.api).toBe("none");
  });

  it("reaches no journey for a declaration of types", () => {
    expect(reachOf("src/version.d.ts").journeys).toEqual([]);
    expect(reachOf("src/elkjs.d.ts").journeys).toEqual([]);
  });

  it.each([
    "README.md",
    "docs/dsl/arch.md",
    "test/parity.test.ts",
    ".github/workflows/ci.yml",
    "scripts/release-report.mjs",
    "e2e/notes.spec.ts",
  ])("%s reaches none", (file) => {
    expect(reachOf(file).journeys).toEqual([]);
  });

  it("treats qa/: a test reaches itself, a helper every test, a list or a browser script none", () => {
    expect(reachOf("qa/props/turn.test.ts")).toMatchObject({ journeys: [], qa: ["qa/props/turn.test.ts"] });
    expect(reachOf("qa/props/gen.ts").qa).toBe("all");
    expect(reachOf("vitest.config.ts").qa).toBe("all");
    expect(reachOf("qa/workflows.md").qa).toEqual([]);
    expect(reachOf("qa/browser/survey.mjs").qa).toEqual([]);
  });

  it("selects J-TABLES' specs and tests for a change to src/table/ only", () => {
    expect(select(["src/table/parse.ts"], () => true)).toEqual({
      journeys: ["J-TABLES"],
      specs: ["failure-states.spec.ts", "tables.spec.ts"],
      whole: ["tables.spec.ts"],
      titled: { "failure-states.spec.ts": ["J-TABLES"] },
      qa: ["qa/props/save-model.test.ts", "qa/props/table-model.test.ts"],
      api: "none",
      unknown: [],
    });
  });

  it("selects everything when one path is unknown, and says which", () => {
    expect(select(["src/table/parse.ts", "server/vault.ts"])).toEqual({
      journeys: "all",
      specs: "all",
      whole: "all",
      titled: {},
      qa: "all",
      api: "all",
      unknown: ["server/vault.ts"],
    });
  });

  it("names each journey's own tests of a titled spec, and the whole spec for one with none", () => {
    const s = select(["src/note/markdown.ts", "src/table/parse.ts"], () => true);
    expect(s.titled).toEqual({ "failure-states.spec.ts": ["J-NOTES", "J-TABLES"] });
    expect(s.whole).not.toContain("failure-states.spec.ts");
    const lock = select(["src/ui/Lock.tsx", "src/note/markdown.ts"], () => true);
    expect(lock.whole).toContain("failure-states.spec.ts");
    expect(lock.titled).toEqual({});
  });

  it("reads a glob as the map means it", () => {
    expect(globRe("src/ui/{Task,task}*").test("src/ui/TaskBoard.tsx")).toBe(true);
    expect(globRe("src/ui/{Task,task}*").test("src/ui/tabs/Task.tsx")).toBe(false);
    expect(globRe("src/table/**").test("src/table/a/b.ts")).toBe(true);
    expect(globRe("core/**").test("core/Cargo.toml")).toBe(true);
    expect(globRe("src/styles/{base,chrome}.css").test("src/styles/basexcss")).toBe(false);
  });
});

describe("the api tests, the titled specs and the slow ones (#1274, #1273, #1278)", () => {
  it("reaches the api tests from what they stand on, and from nothing else of src/note/", () => {
    expect(reachesApi("server/sync/engine.ts")).toBe(true);
    expect(reachesApi("api/test/routes.test.ts")).toBe(true);
    expect(reachesApi("src/note/merge.ts")).toBe(true);
    expect(reachesApi("src/note/markdown.ts")).toBe(false);
    expect(reachesApi("src/ui/NoteView.tsx")).toBe(false);
    expect(select(["src/note/markdown.ts"], () => true).api).toBe("none");
    expect(select(["server/sync/engine.ts"], () => true).api).toBe("all");
  });

  it("matches a file for every glob of API_PATHS, so none is a typo", () => {
    expect(API_PATHS.length).toBeGreaterThan(10);
    expect(rulesCoverage().filter((p: string) => p.startsWith("API_PATHS"))).toEqual([]);
  });

  it("lists a titled spec's journeys in the map, and the slow spec in a journey", () => {
    for (const [spec, ids] of Object.entries(TITLED) as [string, string[]][]) {
      for (const id of ids) expect(JOURNEYS[id].specs).toContain(spec);
    }
    for (const spec of Object.keys(SLOW)) {
      expect(Object.values(JOURNEYS).some((j) => (j as { specs: string[] }).specs.includes(spec))).toBe(true);
    }
  });

  it("keeps the tab memory test in J-SHELL, so the coverage check still holds it", () => {
    expect(JOURNEYS["J-SHELL"].specs).toContain("doctabs-memory.spec.ts");
  });
});

describe("the baseline", () => {
  it("counts the journeys of phase 1, and the checks each one is missing", () => {
    const b = baseline({
      "J-A": { bar: { B1: true, B2: true, B3: 912, B4: true, B5: true, B6: true } },
      "J-B": { bar: { B1: true } },
      "J-S": { phase: 2, bar: {} },
    });
    expect(b).toEqual({
      baselined: 1,
      total: 2,
      journeys: {
        "J-A": { missing: [], exceptions: { B3: 912 } },
        "J-B": { missing: ["B2", "B3", "B4", "B5", "B6"], exceptions: {} },
      },
    });
  });

  it("is the twenty-four journeys left of phase 1 today", () => {
    expect(baseline().total).toBe(24);
    expect(Object.keys(JOURNEYS)).toHaveLength(25);
  });
});
