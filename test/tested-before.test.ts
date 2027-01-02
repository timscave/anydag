import { describe, expect, it } from "vitest";

// @ts-expect-error — a plain `.mjs` with no types, as every script beside it
import { landed, queued, recordName } from "../scripts/tested-before.mjs";

/**
 * **When the merge queue and a push to `develop` may rely on an earlier run** (#1266, #1270). A wrong
 * yes lands code nothing tested, so almost every case here is a no: each starts from the one group
 * that is a yes and changes one thing about it.
 */
const REPO = "timscave/anydag";
const CI = ".github/workflows/ci.yml";
const E2E = ".github/workflows/e2e.yml";
const base = "b".repeat(40);
const tree = "7".repeat(40);
const head = "a".repeat(40);

type Run = { id: number; path: string; run_number: number; html_url: string; head_repository: { full_name: string } };
type World = {
  pull: unknown;
  runs: Run[];
  jobs: Record<number, { name: string; status: string; conclusion: string | null }[]>;
  artifacts: Record<number, { name: string; expired: boolean }[]>;
};

const run = (id: number, path: string, repo = REPO): Run => ({
  id,
  path,
  run_number: id,
  html_url: `https://github.test/runs/${id}`,
  head_repository: { full_name: repo },
});
const job = (name: string, conclusion: string | null = "success", status = "completed") => ({ name, status, conclusion });

/** A pull request that passed both workflows on `tree` and `base`. */
const passed = (): World => ({
  pull: { base: { ref: "develop" }, head: { sha: head, repo: { full_name: REPO } } },
  runs: [run(1, CI), run(2, E2E)],
  jobs: { 1: [job("unit"), job("CI passed")], 2: [job("e2e"), job("report", null, "in_progress")] },
  artifacts: {
    1: [{ name: recordName(tree, base), expired: false }],
    2: [{ name: recordName(tree, base), expired: false }],
  },
});

/** The API over a world; it records what was asked, and refuses what it does not know. */
function github(world: World, asked: string[] = []) {
  return async (path: string) => {
    asked.push(path);
    if (path === "pulls/12") return world.pull;
    if (path.startsWith("actions/runs?")) return { workflow_runs: world.runs };
    const m = /^actions\/runs\/(\d+)\/(jobs|artifacts)\?/.exec(path);
    if (m?.[2] === "jobs") return { jobs: world.jobs[Number(m[1])] };
    if (m?.[2] === "artifacts") return { artifacts: world.artifacts[Number(m[1])] };
    throw new Error(`GitHub answered 404 for ${path}`);
  };
}

const group = {
  repo: REPO,
  ref: `refs/heads/gh-readonly-queue/develop/pr-12-${base}`,
  base,
  tree,
  commits: 1,
  files: ["src/note/markdown.ts"],
};

describe("a merge group", () => {
  it("relies on the pull request's runs when it holds the files they passed on, on the same base", async () => {
    const asked: string[] = [];
    const answer = await queued(group, github(passed(), asked));
    expect(answer.tested).toBe(true);
    expect(answer.runs).toEqual(["https://github.test/runs/1", "https://github.test/runs/2"]);
    expect(asked).toContain(`actions/runs?head_sha=${head}&event=pull_request&per_page=100`);
  });

  it.each([
    ["two pull requests", { commits: 2 }],
    ["an empty group", { commits: 0 }],
    ["a base its branch does not name", { base: "c".repeat(40) }],
    ["a branch of another queue", { ref: `refs/heads/gh-readonly-queue/main/pr-12-${base}` }],
    ["no tree", { tree: "" }],
    ["a changed workflow", { files: ["src/a.ts", ".github/workflows/e2e.yml"] }],
    ["a changed action", { files: [".github/actions/gitleaks/action.yml"] }],
    ["a change to the decision itself", { files: ["scripts/tested-before.mjs"] }],
  ])("is tested: %s", async (_what, change) => {
    const asked: string[] = [];
    expect(await queued({ ...group, ...change }, github(passed(), asked))).toMatchObject({ tested: false, runs: [] });
    expect(asked).toEqual([]);
  });

  it.each<[string, (w: World) => void]>([
    [
      "a pull request from a fork",
      (w) => (w.pull = { base: { ref: "develop" }, head: { sha: head, repo: { full_name: "x/y" } } }),
    ],
    ["a pull request into main", (w) => (w.pull = { base: { ref: "main" }, head: { sha: head, repo: { full_name: REPO } } })],
    ["a deleted fork", (w) => (w.pull = { base: { ref: "develop" }, head: { sha: head, repo: null } })],
    ["no run at all", (w) => (w.runs = [])],
    ["no e2e run", (w) => (w.runs = [run(1, CI)])],
    ["a run of another repository", (w) => (w.runs = [run(1, CI, "x/y"), run(2, E2E)])],
    ["a red check", (w) => (w.jobs[1] = [job("unit", "failure"), job("CI passed", "failure")])],
    ["a cancelled run", (w) => (w.jobs[2] = [job("e2e", "cancelled")])],
    ["a skipped check", (w) => (w.jobs[2] = [job("e2e", "skipped")])],
    ["a check still running", (w) => (w.jobs[2] = [job("e2e", null, "in_progress")])],
    ["a required job that is not there", (w) => (w.jobs[1] = [job("unit")])],
    ["another tree", (w) => (w.artifacts[1] = [{ name: recordName("8".repeat(40), base), expired: false }])],
    ["a base that moved", (w) => (w.artifacts[2] = [{ name: recordName(tree, "c".repeat(40)), expired: false }])],
    ["a record that expired", (w) => (w.artifacts[2] = [{ name: recordName(tree, base), expired: true }])],
    ["no record", (w) => (w.artifacts[1] = [])],
  ])("is tested: %s", async (_what, change) => {
    const world = passed();
    change(world);
    expect(await queued(group, github(world))).toMatchObject({ tested: false, runs: [] });
  });

  it("reads the newest run, not an older green one", async () => {
    const world = passed();
    world.runs.push(run(3, CI));
    world.jobs[3] = [job("CI passed", "failure")];
    world.artifacts[3] = [{ name: recordName(tree, base), expired: false }];
    expect((await queued(group, github(world))).tested).toBe(false);
  });
});

describe("a push to develop", () => {
  const sha = "d".repeat(40);

  it("relies on the merge queue's run of the same commit, in the same workflow", async () => {
    const asked: string[] = [];
    const answer = await landed({ repo: REPO, sha, workflow: E2E }, github(passed(), asked));
    expect(answer).toMatchObject({ tested: true, runs: ["https://github.test/runs/2"] });
    expect(asked[0]).toBe(`actions/runs?head_sha=${sha}&event=merge_group&per_page=100`);
  });

  it.each<[string, (w: World) => void]>([
    ["a commit the queue never saw", (w) => (w.runs = [])],
    ["a commit only the other workflow passed", (w) => (w.runs = [run(1, CI)])],
    ["a red queue run", (w) => (w.jobs[2] = [job("e2e", "failure")])],
  ])("is tested: %s", async (_what, change) => {
    const world = passed();
    change(world);
    expect((await landed({ repo: REPO, sha, workflow: E2E }, github(world))).tested).toBe(false);
  });

  it("is tested when the workflow is not one it knows", async () => {
    expect((await landed({ repo: REPO, sha, workflow: ".github/workflows/x.yml" }, github(passed()))).tested).toBe(false);
  });
});
