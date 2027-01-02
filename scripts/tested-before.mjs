#!/usr/bin/env node
/**
 * Have these exact files already passed? One answer, asked by the first job of `ci.yml` and of
 * `e2e.yml`, so that the same tests do not run twice on the same tree:
 *
 *     node scripts/tested-before.mjs           # writes `tested` and `relied_on` to $GITHUB_OUTPUT
 *     node scripts/tested-before.mjs --record  # on a pull request: writes `name`, what it is testing
 *
 * **In the merge queue** (#1270). When `develop` has not moved since a pull request's last run and
 * it is alone in its group, the queue's commit holds the files the pull request just passed on:
 * 35 of 90 landings before this. A group is "tested" only when all of these hold:
 *
 *   - it is one commit, straight on its base: one pull request, with nothing queued ahead of it;
 *   - it changes nothing that decides what runs (`GATE`): a change to a workflow is never skipped;
 *   - the pull request is from this repository and into `develop`;
 *   - for **both** workflows (`REQUIRED`), the newest run on the pull request's head has a green
 *     required check, and says by its record that it tested **this tree on this base**.
 *
 * **Why the base too, when the tree is the same.** A pull request's `unit` and `e2e` are selections
 * (`scripts/e2e-plan.mjs`) and its waste checks are a comparison, all of them against the base. The
 * same files on the same base make the same selection, so the queue would run the same tests; on
 * another base it might not, so it runs.
 *
 * **The record is an artifact's name**, `tested-<tree>-<base>`, which the pull request's run uploads.
 * GitHub tests a pull request as a merge commit nobody can name afterwards: the API gives a run's
 * head, and not what `develop` was when it ran. An artifact of a run is written by that run alone,
 * the run is found from the pull request and not from the name, and it ran this repository's own
 * workflows, since the change touches none. So the name cannot be planted by another run.
 *
 * **On a push to `develop`** (#1266) the question is shorter: did the queue pass this very commit?
 * It did for 83 of 87 pushes. An admin merge, or `main` merged back, has no such run and is tested.
 *
 * **Anything unknown is a no, and a no runs everything**: no run, a red or cancelled one, one still
 * going, an expired record, an error from the API. This never fails its job.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

/** The workflows a pull request must be green in, and the one job in each that the ruleset requires. */
export const REQUIRED = {
  ".github/workflows/ci.yml": "CI passed",
  ".github/workflows/e2e.yml": "e2e",
};

/** What decides which tests run: a change to it is tested in the queue whatever passed before. */
export const GATE = [/^\.github\//, /^scripts\/tested-before\.mjs$/];

const SHA = /^[0-9a-f]{40}$/;
const no = (why) => ({ tested: false, runs: [], why });

/** The record of a run that tests `tree`, for a pull request on `base`. */
export const recordName = (tree, base) => `tested-${tree}-${base}`;

/** The newest run of one workflow in a list of the API's, and only if it is this repository's own. */
function newest(runs, path, repo) {
  const own = runs.filter((r) => r.path === path && r.head_repository?.full_name === repo);
  return own.sort((a, b) => b.run_number - a.run_number)[0] ?? null;
}

/** Whether the run's required job is green, in its latest attempt. The run may still be tidying up. */
async function green(run, job, get) {
  const { jobs = [] } = await get(`actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
  return jobs.some((j) => j.name === job && j.status === "completed" && j.conclusion === "success");
}

/** A merge group: why it must be tested, before anything is asked of GitHub. `null` when it may not need it. */
function groupNeedsTesting({ ref, base, tree, commits, files }) {
  const entry = /^refs\/heads\/gh-readonly-queue\/develop\/pr-(\d+)-([0-9a-f]{40})$/.exec(ref ?? "");
  if (!entry) return "not a queue branch of develop";
  if (!SHA.test(base ?? "") || !SHA.test(tree ?? "")) return "no base or no tree to compare";
  if (entry[2] !== base) return "the group is not on the base its branch names";
  if (commits !== 1) return `${commits} commits in the group, not one pull request alone`;
  const gate = files.find((f) => GATE.some((re) => re.test(f)));
  return gate ? `it changes what decides the tests (${gate})` : null;
}

/**
 * @param {{ repo: string, ref: string, base: string, tree: string, commits: number, files: string[] }} group
 *        `commits` and `files` are what `base..head` holds
 * @param {(path: string) => Promise<any>} get  the GitHub API, under `repos/<repo>/`
 */
export async function queued(group, get) {
  const why = groupNeedsTesting(group);
  if (why) return no(why);
  const number = /\/pr-(\d+)-/.exec(group.ref)[1];
  const pull = await get(`pulls/${number}`);
  if (pull.base?.ref !== "develop" || pull.head?.repo?.full_name !== group.repo || !SHA.test(pull.head?.sha ?? ""))
    return no(`#${number} is not a pull request of this repository into develop`);

  const { workflow_runs = [] } = await get(`actions/runs?head_sha=${pull.head.sha}&event=pull_request&per_page=100`);
  const record = recordName(group.tree, group.base);
  const runs = [];
  for (const [path, job] of Object.entries(REQUIRED)) {
    const run = newest(workflow_runs, path, group.repo);
    if (!run) return no(`#${number} has no run of ${path}`);
    if (!(await green(run, job, get))) return no(`\`${job}\` is not green in #${number}'s newest run (${run.html_url})`);
    const { artifacts = [] } = await get(`actions/runs/${run.id}/artifacts?name=${record}&per_page=100`);
    if (!artifacts.some((a) => a.name === record && a.expired === false))
      return no(`#${number} passed on other files or another base (${run.html_url})`);
    runs.push(run.html_url);
  }
  return { tested: true, runs, why: `#${number} passed on these files and this base` };
}

/**
 * A commit pushed to `develop`: did the merge queue pass it, in the workflow that asks?
 * @param {{ repo: string, sha: string, workflow: string }} push  `workflow` is a key of `REQUIRED`
 */
export async function landed({ repo, sha, workflow }, get) {
  const job = REQUIRED[workflow];
  if (!job || !SHA.test(sha ?? "")) return no("not a commit or a workflow this knows");
  const { workflow_runs = [] } = await get(`actions/runs?head_sha=${sha}&event=merge_group&per_page=100`);
  const run = newest(workflow_runs, workflow, repo);
  if (!run) return no("the merge queue did not test this commit");
  if (!(await green(run, job, get))) return no(`\`${job}\` is not green in the merge queue's run (${run.html_url})`);
  return { tested: true, runs: [run.html_url], why: "the merge queue passed this commit" };
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const lines = (s) => s.split("\n").filter(Boolean);

/** The API under `repos/<repo>/`, with the job's own token. An answer that is not a 200 is an error. */
function api(repo, token) {
  return async (path) => {
    const r = await fetch(`${process.env.GITHUB_API_URL ?? "https://api.github.com"}/repos/${repo}/${path}`, {
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${path}`);
    return r.json();
  };
}

/** The event's own question, or a plain no for an event that has none. */
async function ask(env) {
  const repo = env.GITHUB_REPOSITORY;
  const get = api(repo, env.GH_TOKEN);
  if (env.GITHUB_EVENT_NAME === "merge_group") {
    const {
      base_sha: base,
      head_ref: ref,
      head_sha: head,
    } = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, "utf8")).merge_group;
    return queued(
      {
        repo,
        ref,
        base,
        tree: git("rev-parse", `${head}^{tree}`),
        commits: Number(git("rev-list", "--count", `${base}..${head}`)),
        /* A rename is both its paths, so a file moved out of `.github/` still counts as a change there. */
        files: lines(git("diff", "--name-only", "--no-renames", base, head)),
      },
      get,
    );
  }
  if (env.GITHUB_EVENT_NAME === "push" && env.GITHUB_REF === "refs/heads/develop") {
    /* `owner/repo/.github/workflows/ci.yml@refs/heads/develop` */
    const workflow = (env.GITHUB_WORKFLOW_REF ?? "").replace(`${repo}/`, "").replace(/@.*$/, "");
    return landed({ repo, sha: env.GITHUB_SHA, workflow }, get);
  }
  return no(`a ${env.GITHUB_EVENT_NAME} is always tested`);
}

const output = (pairs) => {
  const text = Object.entries(pairs).map(([k, v]) => `${k}=${v}\n`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, text.join(""));
};

async function main(argv) {
  if (argv.includes("--record")) {
    const { pull_request: pr } = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
    const name = recordName(git("rev-parse", "HEAD^{tree}"), pr.base.sha);
    console.log(name);
    return output({ name });
  }
  const answer = await ask(process.env).catch((e) => no(`could not tell: ${e.message}`));
  const said = answer.tested
    ? `Not run again: ${answer.why}. It relies on ${answer.runs.join(" and ")}`
    : `Everything this run owes is run: ${answer.why}`;
  console.log(said);
  if (answer.tested && process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${said}\n`);
  output({ tested: answer.tested, relied_on: answer.runs.join(" ") });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
