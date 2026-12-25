#!/usr/bin/env node
// What a CI run has to do: the slow parts of `task ci` each run only when
// something they read has changed since they last passed.
//   node scripts/ci-plan.mjs      print the plan; in GitHub Actions, also hand it to the jobs that follow
// A part's fingerprint is a hash of every tracked file it could read, at the
// commit under test. When a part passes, CI keeps a marker named for its
// fingerprint (an artifact, passed-<part>-<fingerprint>); a later run that
// finds the marker has the proof that these very files passed, and skips the
// part. Anything else runs it: a file not listed below counts for every part,
// a marker that cannot be read counts as none, and a push to the default
// branch - what is deployed - runs everything.
// Plain JavaScript with no dependencies: the plan is made before anything is installed.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";

// What no part of `task ci` reads to decide whether the API works. The gates
// that hold these files themselves (docs:check, readme:check, skills:check,
// changelog:check) are in `task check`, which CI runs every time.
const WORDS = [/\.md$/, /^docs\//, /^site\//, /^LICENSE$/, /^\.stage$/, /^\.github\/(ISSUE_TEMPLATE\/|PULL_REQUEST_TEMPLATE\.md$|dependabot\.yml$)/];
// Read by the gates that need no stack, and by nothing that runs on one.
const STATIC_ONLY = [/^test\//, /^conformance\.json$/, /^http\//, /^rules\//, /^\.spectral[^/]*\.yaml$/, /^vitest\.config\.ts$/];
// Read by the scenarios, and never by the Lambda or the fuzz run that calls it.
const SCENARIOS_ONLY = [/^steps\//, /^specs\/features\//, /^cucumber\.mjs$/];

/** The parts of `task ci` that can be skipped, and what each does not read. Everything else, it reads. */
export const PARTS = {
  // Every gate that needs no stack (task ci:static).
  static: [...WORDS],
  // The feature files against a stack, and what the components test on it.
  scenarios: [...WORDS, ...STATIC_ONLY],
  // The fuzz run against a stack.
  fuzz: [...WORDS, ...STATIC_ONLY, ...SCENARIOS_ONLY],
};

/** The files a part reads, of `files` as `git ls-files -s` lists them: "<mode> <blob> <stage>\t<path>". */
export function inputs(part, files) {
  return files.filter((line) => !PARTS[part].some((pattern) => pattern.test(line.slice(line.indexOf("\t") + 1))));
}

/**
 * The callers the fuzz run signs in as (fuzz.json), each a job of its own. Only their names: local/fuzz.ts
 * holds the file to what it may say, so a file that cannot be read here is one job, which fails saying why.
 */
export function fuzzCallers(text) {
  try {
    const subjects = text === undefined ? [] : JSON.parse(text).callers.map((caller) => caller.subject);
    return subjects.length > 0 && subjects.every((subject) => typeof subject === "string") ? subjects : ["fuzz"];
  } catch {
    return ["fuzz"];
  }
}

/** A part's fingerprint: the same whenever every file it reads is the same. */
export function fingerprint(part, files) {
  return createHash("sha256").update([part, ...inputs(part, files)].join("\n")).digest("hex").slice(0, 32);
}

/** Whether a run of this repository's own - not a fork's - left a marker of that name that is still kept. */
async function passed(name) {
  const { GITHUB_API_URL: api, GITHUB_REPOSITORY: repository, GITHUB_TOKEN: token } = process.env;
  if (!api || !repository || !token) return false;
  try {
    const response = await fetch(`${api}/repos/${repository}/actions/artifacts?name=${name}&per_page=20`, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" } });
    if (!response.ok) return false;
    const { artifacts = [] } = await response.json();
    return artifacts.some((artifact) => !artifact.expired && artifact.workflow_run && artifact.workflow_run.head_repository_id === artifact.workflow_run.repository_id);
  } catch {
    return false;
  }
}

if (process.argv[1]?.endsWith("ci-plan.mjs")) {
  const listed = spawnSync("git", ["ls-files", "-s"], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (listed.status !== 0) {
    console.error(`ci-plan: git ls-files failed\n${listed.stderr}`);
    process.exit(1);
  }
  const files = listed.stdout.split("\n").filter(Boolean);
  // A stack is only worth bringing up for an API that is implemented: before then `task ci` is red by design, and says so sooner.
  const stage = existsSync(".stage") ? readFileSync(".stage", "utf8").trim() : "implemented";
  const everything = process.env.GITHUB_EVENT_NAME === "push";
  const plan = {};
  for (const part of Object.keys(PARTS)) {
    const print = fingerprint(part, files);
    const marker = `passed-${part}-${print}`;
    const decision = part !== "static" && stage !== "implemented" ? "blocked" : !everything && (await passed(marker)) ? "skip" : "run";
    plan[part] = decision;
    plan[`${part}_marker`] = marker;
    const why = { run: everything ? "a push to the default branch runs everything" : "no run has passed with these files", skip: `these files have passed before (${marker})`, blocked: `.stage is "${stage}": there is no implemented API to bring up` };
    console.log(`${part.padEnd(10)} ${decision.padEnd(8)} ${inputs(part, files).length} files - ${why[decision]}`);
  }
  plan.fuzz_callers = JSON.stringify(fuzzCallers(existsSync("fuzz.json") ? readFileSync("fuzz.json", "utf8") : undefined));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(plan).map(([name, value]) => `${name}=${value}\n`).join(""));
}
