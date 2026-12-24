import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// An API's own tasks live in Taskfile.api.yml, beside the skeleton's Taskfile.
const dirs: string[] = [];
function taskIn(api: string | undefined, ...args: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "taskfile-"));
  dirs.push(dir);
  copyFileSync("Taskfile.yml", join(dir, "Taskfile.yml"));
  writeFileSync(join(dir, "telemetry.env"), "");
  if (api !== undefined) writeFileSync(join(dir, "Taskfile.api.yml"), api);
  // Outside the repository there is no tsx, should the shell's NODE_OPTIONS name it.
  return spawnSync("task", ["--color=false", ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "" } });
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
