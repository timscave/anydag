import { afterEach, describe, expect, it, vi } from "vitest";

// @ts-expect-error — a plain `.mjs` with no types, as every script beside it
import { kindOf, plan, stillThere } from "../scripts/e2e-plan.mjs";

/**
 * **What a change asks of the browser suite** — the rule `.githooks/pre-push` and the `e2e`
 * workflow both read (`scripts/e2e-plan.mjs` says it in full). Held here because a wrong answer in
 * either direction is silent: too little and a push goes out untested, too much and the hook is the
 * thing people turn off.
 */
describe("kindOf", () => {
  it.each([
    ["README.md", "ignore"],
    ["docs/dsl/arch.md", "ignore"],
    ["CLAUDE.md", "ignore"],
    [".github/workflows/ci.yml", "ignore"],
    ["test/parity.test.ts", "ignore"],
    ["desktop/main.ts", "ignore"],
    ["scripts/check-theme.mjs", "ignore"],
    ["scripts/check-duplication.mjs", "ignore"],
    ["scripts/lib/change.mjs", "ignore"],
    ["scripts/complexity-baseline.json", "ignore"],
    [".jscpd.json", "ignore"],
    /* a `.md` under boards/ is a fixture the suite draws, not prose */
    ["boards/local/reference/erd.board.md", "pixels"],
    ["boards/local/demo.board.md", "pixels"],
    ["src/layout/size.ts", "pixels"],
    ["src/styles/chrome.css", "pixels"],
    ["src/styles/chrome/03-sidebar.css", "pixels"],
    ["icons/data/icons.json", "pixels"],
    ["themes/paper/theme.json", "pixels"],
    ["src/ui/Sidebar.tsx", "chrome"],
    ["src/settings/panes/About.tsx", "chrome"],
    ["src/note/markdown.ts", "app"],
    ["server/vault.ts", "app"],
    ["cli/main.ts", "app"],
    ["vite.config.ts", "app"],
    ["scripts/dev.sh", "app"],
    ["some/path/nobody/has/heard/of.ts", "app"],
    ["api/server/app.ts", "sync"],
    ["server/sync/engine.ts", "sync"],
    ["playwright.config.ts", "harness"],
    ["package-lock.json", "harness"],
    ["scripts/e2e-docker.sh", "harness"],
    [".github/workflows/e2e.yml", "harness"],
    ["e2e/notes.spec.ts", "spec"],
    ["e2e/keys.ts", "spec"],
    ["e2e/reference.spec.ts-snapshots/reference-erd-paper-linux.png", "snapshot"],
  ])("%s is %s", (file, kind) => {
    expect(kindOf(file)).toBe(kind);
  });
});

/** The alternatives of a plan's `--grep`, unescaped. */
const parts = (grep: string | null) => (grep ?? "").split("|").map((p) => p.replace(/\\/g, ""));

describe("plan", () => {
  it("runs nothing for prose, CI config and unit tests", () => {
    const p = plan(["README.md", "docs/PARITY.md", ".github/workflows/ci.yml", "test/x.test.ts"]);
    expect(p.run).toBe(false);
    expect(p.grep).toBeNull();
  });

  it("runs nothing for no change at all", () => {
    expect(plan([]).run).toBe(false);
  });

  it("runs the smoke tier and the specs of the journeys application code reaches (#828)", () => {
    const p = plan(
      ["src/table/parse.ts", "README.md"],
      () => [],
      () => true,
    );
    expect(p).toMatchObject({
      run: true,
      journeys: ["J-TABLES"],
      qa: ["qa/props/save-model.test.ts", "qa/props/table-model.test.ts"],
    });
    /* J-TABLES' tests in the failure-state matrix are its own (#1273), not the whole file. */
    expect(p.grep).toBe("@smoke|tables\\.spec\\.ts|failure-states\\.spec\\.ts.*\\bJ-TABLES\\b");
  });

  it("runs the whole suite, and every qa/ test, for application code the journey map does not know", () => {
    expect(plan(["server/routes/docs.ts", "README.md"])).toMatchObject({ run: true, grep: null, journeys: "all", qa: "all" });
  });

  it("adds the screenshots when a change can move pixels", () => {
    for (const file of ["src/layout/route.ts", "boards/local/reference/erd.board.md"]) {
      const p = plan([file]);
      expect(p.journeys).toEqual(["J-DIAGRAM"]);
      expect(parts(p.grep)).toEqual(expect.arrayContaining(["@smoke", "reference.spec.ts", "surfaces.spec.ts", "chart.spec.ts"]));
    }
  });

  it("adds every surface's light and dark pictures when the chrome changes", () => {
    expect(plan(["src/ui/Sidebar.tsx"]).journeys).toEqual(["J-SHELL"]);
    expect(parts(plan(["src/ui/Sidebar.tsx"]).grep)).toEqual(
      expect.arrayContaining(["@smoke", "surfaces.spec.ts", "sidebar.spec.ts"]),
    );
    expect(parts(plan(["src/settings/panes/About.tsx"]).grep)).toEqual(
      expect.arrayContaining(["@smoke", "surfaces.spec.ts", "settings.spec.ts"]),
    );
  });

  it("adds the sync spec for the sync server", () => {
    expect(plan(["api/server/routes/logs.ts"]).grep).toBe("@smoke|sync\\.spec\\.ts");
  });

  it("runs the specs a change under e2e/ reaches, and only those, when nothing else changed", () => {
    const traced = () => ["/repo/e2e/notes.spec.ts", "/repo/e2e/refs.spec.ts"];
    const p = plan(["e2e/notes.spec.ts"], traced);
    expect(p.grep).toBe("notes\\.spec\\.ts|refs\\.spec\\.ts");
    expect(p.run).toBe(true);
  });

  it("runs the whole suite when a change under e2e/ reaches no spec", () => {
    expect(plan(["e2e/global-setup.ts"], () => [])).toMatchObject({ run: true, grep: null });
  });

  it("owns a snapshot change to the spec its directory is named for", () => {
    expect(plan(["e2e/export.spec.ts-snapshots/architecture-item-linux.png"], () => []).grep).toBe("export\\.spec\\.ts");
  });

  it("is the union of everything the changes ask for", () => {
    const p = plan(["src/render/Math.tsx", "src/table/parse.ts", "e2e/math.spec.ts", "docs/x.md"], () => ["math.spec.ts"]);
    expect(p.journeys).toEqual(["J-DIAGRAM", "J-TABLES"]);
    expect(parts(p.grep)).toEqual(
      expect.arrayContaining([
        "@smoke",
        "math.spec.ts",
        "reference.spec.ts",
        "surfaces.spec.ts",
        "tables.spec.ts",
        "chart.spec.ts",
      ]),
    );
  });

  it("names a change's qa/ tests: its journeys', a changed test itself, all for a helper", () => {
    expect(
      plan(
        ["src/table/parse.ts"],
        () => [],
        () => true,
      ).qa,
    ).toEqual(["qa/props/save-model.test.ts", "qa/props/table-model.test.ts"]);
    expect(plan(["qa/props/turn.test.ts"]).qa).toEqual(["qa/props/turn.test.ts"]);
    expect(plan(["qa/props/gen.ts"]).qa).toBe("all");
    expect(plan(["docs/x.md", "test/a.test.ts"]).qa).toEqual([]);
  });

  it("leaves out a journey's qa/ test that has not landed yet", () => {
    expect(
      plan(
        ["src/table/parse.ts"],
        () => [],
        () => false,
      ).qa,
    ).toEqual([]);
  });

  it("proves the suite still runs when the way it is run changes", () => {
    expect(plan(["playwright.config.ts"]).grep).toBe("@smoke");
  });
});

/** The regular expression of one `--grep` alternative, as Playwright reads it: case-insensitively. */
const matches = (alternative: string, title: string) => new RegExp(alternative, "i").test(title);
/** A test's title as `--grep` sees it: the file, then the test's own title. */
const titled = (file: string, title: string) => `${file} ${title}`;

describe("a change to specs only, with the trace off (#1269)", () => {
  /* CI's plan job has no node_modules, so Playwright cannot be asked: `null`. */
  const off = () => null;

  it("is planned from the spec names, and is one shard's work", () => {
    const p = plan(["e2e/notes.spec.ts"], off);
    expect(p).toMatchObject({ run: true, grep: "notes\\.spec\\.ts", small: true });
    expect(plan(["e2e/notes.spec.ts", "e2e/tables.spec.ts", "e2e/refs.spec.ts"], off).small).toBe(true);
  });

  it("is not small past three specs, and a selection of anything else is not small", () => {
    expect(plan(["e2e/a.spec.ts", "e2e/b.spec.ts", "e2e/c.spec.ts", "e2e/d.spec.ts"], off).small).toBe(false);
    expect(plan(["src/table/parse.ts"], off).small).toBe(false);
    expect(plan(["src/ui/Sidebar.tsx", "e2e/notes.spec.ts"], off).small).toBe(false);
    expect(plan(["README.md"], off).small).toBe(false);
  });

  it("is the whole suite for a helper, which names no spec, and for global-setup.ts", () => {
    expect(plan(["e2e/keys.ts"], off)).toMatchObject({ run: true, grep: null, small: false });
    expect(plan(["e2e/global-setup.ts"], off)).toMatchObject({ run: true, grep: null, small: false });
  });

  it("is the whole suite for a spec and a helper together: never smaller than what the shards then run", () => {
    expect(plan(["e2e/notes.spec.ts", "e2e/keys.ts"], off)).toMatchObject({ grep: null, small: false });
    expect(plan(["e2e/keys.ts", "e2e/notes.spec.ts"], off)).toMatchObject({ grep: null, small: false });
  });

  it("is the whole suite for a helper when Playwright answers nothing, or cannot be asked", () => {
    expect(plan(["e2e/keys.ts"], () => []).grep).toBeNull();
    expect(plan(["e2e/keys.ts"], () => null).grep).toBeNull();
  });

  it("is whole for global-setup.ts even beside a change that reaches journeys, and whatever Playwright answers", () => {
    expect(plan(["e2e/global-setup.ts", "src/table/parse.ts"], () => ["/repo/e2e/notes.spec.ts"]).grep).toBeNull();
  });

  it("asks Playwright for a helper and runs what it answers, with the specs named beside them", () => {
    const p = plan(["e2e/keys.ts", "e2e/refs.spec.ts"], () => ["/repo/e2e/notes.spec.ts", "/repo/e2e/dock.spec.ts"]);
    expect(p.grep).toBe("dock\\.spec\\.ts|notes\\.spec\\.ts|refs\\.spec\\.ts");
    expect(p.small).toBe(true);
  });

  it("names the spec of a baseline image, and only that, for a change to screenshots alone", () => {
    const p = plan(["e2e/export.spec.ts-snapshots/x-linux.png"], off);
    expect(p.grep).toBe("export\\.spec\\.ts");
  });
});

describe("the journeys' own failure-state tests (#1273)", () => {
  /* The alternatives as they are passed, backslashes kept. */
  const ids = (grep: string | null) => (grep ?? "").split("|").filter((a) => a.startsWith("failure-states"));
  const grepOf = (files: string[]) =>
    plan(
      files,
      () => [],
      () => true,
    ).grep ?? "";
  const picks = (grep: string, title: string) =>
    grep.split("|").some((alt) => matches(alt, titled("e2e/failure-states.spec.ts", title)));

  it("runs only J-NOTES' tests for a change that reaches only J-NOTES", () => {
    const grep = grepOf(["src/ui/NoteTitle.tsx"]);
    expect(grep).not.toContain("failure-states\\.spec\\.ts|");
    expect(picks(grep, "J-NOTES · note · stale")).toBe(true);
    expect(picks(grep, "J-TABLES · table · stale")).toBe(false);
    expect(picks(grep, "J-TASKS · task card · refused")).toBe(false);
    expect(picks(grep, "J-CANVAS · board, in place · locked")).toBe(false);
  });

  it("runs each reached journey's tests, and only those, for several", () => {
    const grep = grepOf(["src/note/markdown.ts", "src/table/parse.ts"]);
    expect(ids(grep).sort()).toEqual(["failure-states\\.spec\\.ts.*\\bJ-NOTES\\b", "failure-states\\.spec\\.ts.*\\bJ-TABLES\\b"]);
    expect(picks(grep, "J-NOTES · note · first read")).toBe(true);
    expect(picks(grep, "J-TABLES · table · deleted")).toBe(true);
    expect(picks(grep, "J-FILES · upload · refused")).toBe(false);
  });

  it("does not take a journey whose id is the start of another's", () => {
    const grep = grepOf(["src/table/parse.ts"]);
    expect(picks(grep, "J-TABLES · table · stale")).toBe(true);
    expect(picks(grep, "J-TAGS · x · stale")).toBe(false);
  });

  it("runs the whole file for a change to the spec itself", () => {
    const p = plan(["e2e/failure-states.spec.ts"], () => ["/repo/e2e/failure-states.spec.ts"]);
    expect(p.grep).toBe("failure-states\\.spec\\.ts");
    expect(picks(p.grep ?? "", "J-EVENTS · event card · refused")).toBe(true);
  });

  it("runs the whole file for a helper it imports, as Playwright traces it", () => {
    const p = plan(["e2e/hover.ts"], () => ["/repo/e2e/failure-states.spec.ts", "/repo/e2e/notes.spec.ts"]);
    expect(parts(p.grep)).toEqual(expect.arrayContaining(["failure-states.spec.ts", "notes.spec.ts"]));
  });

  it("runs the whole file for a journey that lists it and has no tests of its own in it (J-LOCK)", () => {
    const grep = grepOf(["src/ui/Lock.tsx"]);
    expect(parts(grep)).toContain("failure-states.spec.ts");
    expect(picks(grep, "J-TASKS · task card · locked")).toBe(true);
  });

  it("takes the whole file when a journey asks for a part and another for all of it", () => {
    const grep = grepOf(["src/note/markdown.ts", "src/ui/Lock.tsx"]);
    expect(parts(grep)).toContain("failure-states.spec.ts");
    expect(ids(grep)).toEqual(["failure-states\\.spec\\.ts"]);
  });

  it("names the file once when a change to the spec itself comes beside a journey's own tests", () => {
    const traced = () => ["/repo/e2e/failure-states.spec.ts"];
    const p = plan(["e2e/failure-states.spec.ts", "src/note/markdown.ts"], traced, () => true);
    expect(ids(p.grep)).toEqual(["failure-states\\.spec\\.ts"]);
  });

  it("runs the whole file for a baseline image of it, or for every journey", () => {
    expect(plan(["e2e/failure-states.spec.ts-snapshots/a-linux.png"], () => []).grep).toBe("failure-states\\.spec\\.ts");
    expect(plan(["server/vault.ts"]).grep).toBeNull();
  });

  it("runs the tests of events, projects and Settings for a change to each", () => {
    expect(ids(grepOf(["src/calendar/week.ts"]))).toContain("failure-states\\.spec\\.ts.*\\bJ-EVENTS\\b");
    expect(ids(grepOf(["src/note/project.ts"]))).toContain("failure-states\\.spec\\.ts.*\\bJ-PROJECTS\\b");
    expect(ids(grepOf(["src/settings/export.ts"]))).toContain("failure-states\\.spec\\.ts.*\\bJ-SETTINGS\\b");
  });

  it("leaves out the tests of a journey the change does not reach, and the spec for one that does not list it", () => {
    expect(grepOf(["src/table/parse.ts"])).not.toContain("J-EVENTS");
    expect(grepOf(["src/ui/updates.ts"])).not.toContain("failure-states");
  });
});

describe("a spec that is gone", () => {
  const exists = (f: string) => f === "e2e/notes.spec.ts";

  it("is not asked for, nor for its baselines: a grep of it alone selects no test, and Playwright fails on that", () => {
    const files = ["e2e/gone.spec.ts", "e2e/gone.spec.ts-snapshots/a-linux.png"];
    expect(stillThere(files, exists)).toEqual([]);
    expect(plan(stillThere(files, exists)).run).toBe(false);
  });

  it("leaves every other path, a deleted helper too, which still reaches every spec", () => {
    const files = ["e2e/notes.spec.ts", "e2e/gone.spec.ts", "e2e/gone.ts", "src/gone.ts"];
    expect(stillThere(files, exists)).toEqual(["e2e/notes.spec.ts", "e2e/gone.ts", "src/gone.ts"]);
  });
});

describe("what a pull request leaves out (#1278)", () => {
  it("leaves out the tab memory test for a change to the chrome, and says so", () => {
    const p = plan(["src/ui/Sidebar.tsx"]);
    expect(p.grepInvert).toBe("doctabs-memory\\.spec\\.ts");
    expect(parts(p.grep)).not.toContain("doctabs-memory.spec.ts");
    expect(parts(p.grep)).toContain("doctabs.spec.ts");
    expect(p.why).toContain("without doctabs-memory.spec.ts");
  });

  it("runs it for a change under src/ui/tabs/", () => {
    const p = plan(["src/ui/tabs/DocTabs.tsx"]);
    expect(p.grepInvert).toBeNull();
    expect(parts(p.grep)).toContain("doctabs-memory.spec.ts");
  });

  it("runs it for the spec itself, and for a helper that Playwright traces to it", () => {
    expect(plan(["e2e/doctabs-memory.spec.ts"], () => ["/repo/e2e/doctabs-memory.spec.ts"])).toMatchObject({
      grep: "doctabs-memory\\.spec\\.ts",
      grepInvert: null,
    });
    const viaHelper = plan(["e2e/vault.ts"], () => ["/repo/e2e/doctabs-memory.spec.ts", "/repo/e2e/notes.spec.ts"]);
    expect(viaHelper.grepInvert).toBeNull();
    expect(parts(viaHelper.grep)).toContain("doctabs-memory.spec.ts");
  });

  it("leaves it out of a whole-suite selection too, with the grep inverted", () => {
    expect(plan(["server/vault.ts"])).toMatchObject({ grep: null, grepInvert: "doctabs-memory\\.spec\\.ts" });
    expect(plan(["e2e/keys.ts"], () => null)).toMatchObject({ grep: null, grepInvert: "doctabs-memory\\.spec\\.ts" });
  });

  it("runs the whole suite with it when tabs changed beside an unknown path", () => {
    expect(plan(["server/vault.ts", "src/ui/tabs/keep.ts"])).toMatchObject({ grep: null, grepInvert: null });
  });

  it("leaves nothing out of a run that does not run", () => {
    expect(plan(["README.md"])).toMatchObject({ run: false, grepInvert: null });
  });

  it("does not take the name of another spec that starts the same", () => {
    const invert = plan(["src/ui/Sidebar.tsx"]).grepInvert ?? "";
    expect(new RegExp(invert, "i").test(titled("doctabs.spec.ts", "x"))).toBe(false);
    expect(new RegExp(invert, "i").test(titled("doctabs-memory.spec.ts", "ten notes in tabs"))).toBe(true);
  });
});

describe("the api server's tests (#1274)", () => {
  it.each([
    "src/note/markdown.ts",
    "src/table/parse.ts",
    "src/ui/NoteView.tsx",
    "server/routes/turn.ts",
    "server/tags.ts",
    "e2e/notes.spec.ts",
    "README.md",
    "docs/architecture/notes.md",
    "test/notes.test.ts",
    "qa/props/note-body.test.ts",
  ])("leaves them out for a change to %s", (file) => {
    expect(plan([file], () => []).api).toBe("none");
  });

  it.each([
    "server/sync/engine.ts",
    "server/routes/sync.ts",
    "src/sync/WorkNotice.tsx",
    "src/settings/sync.ts",
    "api/server/app.ts",
    "api/test/routes.test.ts",
    "deploy/compose.yaml",
    "server/routes/telemetry.ts",
    "server/feedback.ts",
    "src/telemetry/Prompt.tsx",
    "src/note/merge.ts",
    "server/ids.ts",
  ])("runs them for a change to %s", (file) => {
    expect(plan([file], () => []).api).toBe("all");
  });

  it.each([
    "vitest.config.ts",
    "qa/setup.ts",
    "test/server/answers.setup.ts",
    "package.json",
    "package-lock.json",
    "scripts/checks.sh",
    ".githooks/pre-push",
    ".github/workflows/checks.yml",
  ])("runs them for %s, which decides how the unit suite runs", (file) => {
    expect(plan([file], () => []).api).toBe("all");
  });

  it("runs them for anything every journey stands on, and for a path the map does not know", () => {
    for (const file of ["server/vault.ts", "src/App.tsx", "src/ui/Toast.tsx", "some/path/nobody/has/heard/of.ts"]) {
      expect(plan([file], () => []).api).toBe("all");
    }
  });

  it("runs them when one of many paths reaches them", () => {
    expect(plan(["src/note/markdown.ts", "README.md", "server/sync/engine.ts"], () => []).api).toBe("all");
  });

  it("answers `all` when there is nothing to compare with, and when it is a run of the whole suite", () => {
    expect(plan(["server/routes/docs.ts"]).api).toBe("all");
  });
});

describe("vitest.config.ts includes the api tests for API_SELECT (#1274)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  /** The files the unit suite is asked to run, as the config reads the environment afresh. */
  const included = async (api: string | undefined): Promise<string[]> => {
    vi.resetModules();
    vi.stubEnv("API_SELECT", api as string);
    if (api === undefined) delete process.env.API_SELECT;
    const config = (await import("../vitest.config")).default as { test: { include: string[] } };
    return config.test.include;
  };

  it("runs them unset, as the nightly, a release and a push to a branch do", async () => {
    expect(await included(undefined)).toContain("api/**/*.test.ts");
  });

  it("runs them for `all`, and for anything that is not `none`", async () => {
    expect(await included("all")).toContain("api/**/*.test.ts");
    expect(await included("")).toContain("api/**/*.test.ts");
    expect(await included("nonsense")).toContain("api/**/*.test.ts");
  });

  it("leaves them out for `none`, and nothing else of the suite", async () => {
    const include = await included("none");
    expect(include).not.toContain("api/**/*.test.ts");
    expect(include).toContain("test/**/*.test.ts");
  });
});
