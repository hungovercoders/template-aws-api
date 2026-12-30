import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

// An API's own tasks live in Taskfile.api.yml, beside the skeleton's Taskfile.
const dirs: string[] = [];
function taskIn(api: string | undefined, ...args: string[]) {
  return taskWith({}, api, ...args);
}
function taskWith(env: NodeJS.ProcessEnv, api: string | undefined, ...args: string[]) {
  const dir = env.TASK_DIR ?? mkdtempSync(join(tmpdir(), "taskfile-"));
  dirs.push(dir);
  copyFileSync("Taskfile.yml", join(dir, "Taskfile.yml"));
  writeFileSync(join(dir, "telemetry.env"), "");
  if (api !== undefined) writeFileSync(join(dir, "Taskfile.api.yml"), api);
  // Outside the repository there is no tsx, should the shell's NODE_OPTIONS name it.
  return spawnSync("task", ["--color=false", ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "", ...env } });
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("Taskfile.api.yml", () => {
  it("is not needed", () => {
    expect(taskIn(undefined, "--list-all").status).toBe(0);
  });

  it("adds an API's own tasks beside the skeleton's, under their own names", () => {
    const listed = taskIn("version: '3'\ntasks:\n  products:load:\n    desc: Load the products\n    cmds:\n      - echo loaded\n", "--list-all");
    expect(listed.status).toBe(0);
    expect(listed.stdout).toMatch(/^\* products:load:\s+Load the products$/m);
    expect(listed.stdout).toMatch(/^\* ci:/m);
  });

  it("cannot replace a skeleton task", () => {
    const run = taskIn("version: '3'\ntasks:\n  ci:\n    cmds:\n      - echo green\n", "ci");
    expect(run.status).not.toBe(0);
    expect(run.stdout).not.toContain("green");
    expect(run.stderr).toMatch(/multiple tasks \(ci\)/);
  });
});

// A NODE_OPTIONS already in the shell wins over one the Taskfile sets, so the
// Taskfile sets none: what a command needs to run TypeScript is on the command.
describe("TypeScript in a task", () => {
  const commands = readFileSync("Taskfile.yml", "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"));

  it("is not left to NODE_OPTIONS, which the shell may have set to something else", () => {
    expect(commands.filter((line) => line.includes("NODE_OPTIONS"))).toEqual([]);
  });

  it("has its loader named wherever node runs a TypeScript file", () => {
    const runs = commands.flatMap((line) => line.match(/\bnode\b[^|;&)]*?\.ts\b/g) ?? []);
    expect(runs.length).toBeGreaterThan(0);
    expect(runs.filter((run) => !/^node (--import tsx|--experimental-strip-types) /.test(run))).toEqual([]);
  });

  it("is loaded by cucumber-js whatever NODE_OPTIONS the shell has", () => {
    const run = spawnSync("npx", ["cucumber-js", "--dry-run"], { encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "--max-old-space-size=4096" } });
    expect(run.stderr).not.toContain("ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX");
    expect(run.status).toBe(0);
  }, 60_000);
});

// The table has deletion protection, so a destroy would stop at it with the API
// already removed. It stops before anything is, and says what to do first.
describe("task destroy", () => {
  // A terraform that only answers: what the state says of the table, and a note of what it was asked to do.
  function terraformSaying(protection: string) {
    const dir = mkdtempSync(join(tmpdir(), "taskfile-"));
    mkdirSync(join(dir, "bin"));
    mkdirSync(join(dir, "infra"));
    // The `repo` tag is read before Terraform is asked to do anything.
    mkdirSync(join(dir, "scripts"));
    copyFileSync("scripts/tags.ts", join(dir, "scripts", "tags.ts"));
    // And a pinned spec is fetched first: with no contracts.lock, as here, there is none.
    copyFileSync("scripts/spec-pin.ts", join(dir, "scripts", "spec-pin.ts"));
    writeFileSync(
      join(dir, "bin", "terraform"),
      `#!/bin/sh\necho "$*" >> "${join(dir, "asked")}"\ncase "$*" in *"state show"*) echo '    deletion_protection_enabled        = ${protection}' ;; esac\n`,
    );
    chmodSync(join(dir, "bin", "terraform"), 0o755);
    const run = taskWith({ TASK_DIR: dir, PATH: `${join(dir, "bin")}${delimiter}${process.env.PATH}`, AWS_ENDPOINT_URL: "", TF_STATE_BUCKET: "", TF_VAR_repo: "https://example.com/my-api" }, undefined, "destroy", "NAME=my-api");
    return { run, asked: existsSync(join(dir, "asked")) ? readFileSync(join(dir, "asked"), "utf8") : "" };
  }

  it("removes nothing while the table is protected, and says how the protection is taken off", () => {
    const { run, asked } = terraformSaying("true");
    expect(run.status).not.toBe(0);
    expect(run.stdout).toContain("The table my-api has deletion protection on, so nothing was removed.");
    expect(run.stdout).toContain("task deploy NAME=my-api -- -var table_deletion_protection=false");
    expect(asked).toContain("state show");
    expect(asked).not.toMatch(/ destroy /);
  });

  it("goes ahead once the protection is off", () => {
    const { run, asked } = terraformSaying("false");
    expect(run.status).toBe(0);
    expect(asked).toMatch(/ destroy .*-var name=my-api/);
  });
});

// Task runs generate again only when one of its sources has changed. A contract
// that is not among them leaves src/generated as it was, and nothing says so.
describe("task generate", () => {
  const sources = (parse(readFileSync("Taskfile.yml", "utf8")) as { tasks: { generate: { sources: string[] } } }).tasks.generate.sources;
  const matches = (glob: string, path: string) => new RegExp(`^${glob.replace(/[.+^$()|{}]/g, "\\$&").replace(/\*\*\//g, "(.+/)?").replace(/\*/g, "[^/]*")}$`).test(path);

  it("runs again when any contract changes", () => {
    const contracts = readdirSync("specs/contracts").map((file) => `specs/contracts/${file}`);
    expect(contracts.length).toBeGreaterThan(0);
    expect(contracts.filter((contract) => !sources.some((glob) => matches(glob, contract)))).toEqual([]);
  });

  it("names no source that is not there", () => {
    const files = readdirSync(".", { recursive: true, encoding: "utf8" }).filter((path) => !path.includes("node_modules"));
    expect(sources.filter((glob) => !files.some((path) => matches(glob, path.split("\\").join("/"))))).toEqual([]);
  });
});

describe("ENV, which says what stack a task talks to", () => {
  it("is set in a workflow's environment, not after the task's name, where the script never sees it", () => {
    const workflows = readdirSync(".github/workflows").map((name) => readFileSync(join(".github/workflows", name), "utf8"));
    expect(workflows.flatMap((text) => text.match(/\btask [^\n]*\sENV=\S+/g) ?? [])).toEqual([]);
  });
});
