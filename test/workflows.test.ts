import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

// @ts-expect-error — a plain `.mjs` with no types, as every script beside it
import { REQUIRED } from "../scripts/tested-before.mjs";

/**
 * **What the workflow files promise each other**, which `actionlint` does not check and no pull
 * request shows: the nightly and a release are where it breaks.
 */
type Permissions = Record<string, string>;
type Job = { name?: string; uses?: string; if?: string; needs?: string | string[]; permissions?: Permissions };
type Workflow = { permissions?: Permissions; jobs: Record<string, Job> };

const dir = ".github/workflows";
const read = (file: string) => parse(fs.readFileSync(file, "utf8")) as Workflow;
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".yml"));
const LEVELS = ["none", "read", "write"];
const level = (p: Permissions | undefined, scope: string) => LEVELS.indexOf(p?.[scope] ?? "none");

const calls = files.flatMap((file) => {
  const caller = read(path.join(dir, file));
  return Object.entries(caller.jobs)
    .filter(([, job]) => job.uses?.startsWith("./"))
    .map(([id, job]) => ({ file, id, grants: job.permissions ?? caller.permissions, called: job.uses as string }));
});

describe("a workflow that calls another", () => {
  it("is found", () => {
    expect(calls.map((c) => c.called)).toContain("./.github/workflows/e2e.yml");
  });

  /* A called file that asks for more than its call grants is a `startup_failure`: no job, no message,
     and no nightly (#950). It counts a job the call would skip. */
  it.each(calls)("$file → $id grants what $called asks for", ({ grants, called }) => {
    const workflow = read(called);
    for (const [id, job] of Object.entries(workflow.jobs)) {
      const asks = job.permissions ?? workflow.permissions ?? {};
      for (const scope of Object.keys(asks))
        expect(level(grants, scope), `${id} asks for ${scope}: ${asks[scope]}`).toBeGreaterThanOrEqual(level(asks, scope));
    }
  });
});

describe("the runs the merge queue relies on (#1270)", () => {
  it.each(Object.entries(REQUIRED as Record<string, string>))("%s has the job %s, which always reports", (file, name) => {
    const job = Object.values(read(file).jobs).find((j) => j.name === name);
    expect(job?.if).toMatch(/always\(\)/);
  });

  it.each(Object.keys(REQUIRED as Record<string, string>))("%s records what it tests, and asks before it runs", (file) => {
    const text = fs.readFileSync(file, "utf8");
    expect(text).toContain("run: node scripts/tested-before.mjs\n");
    expect(text).toContain("node scripts/tested-before.mjs --record");
    expect(text).toContain("name: ${{ steps.record.outputs.name }}");
  });
});
