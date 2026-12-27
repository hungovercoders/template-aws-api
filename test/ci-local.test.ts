// `task ci` on a machine (scripts/ci-local.ts): a part runs again whenever a file it reads has changed, committed or not.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { ci, tasks, tree } from "../scripts/ci-local.ts";

function repository(): { dir: string; write: (path: string, text: string) => void; run: (all?: boolean, fail?: string) => string[] } {
  const dir = mkdtempSync(join(tmpdir(), "ci-local-"));
  spawnSync("git", ["init", "-q"], { cwd: dir });
  const write = (path: string, text: string) => (mkdirSync(dirname(join(dir, path)), { recursive: true }), writeFileSync(join(dir, path), text));
  write(".gitignore", ".local/\n");
  write("src/operations/get_thing_v0.ts", "export const a = 1;\n");
  write("steps/given.ts", "// a step\n");
  write("test/thing.test.ts", "// a test\n");
  write("README.md", "# An API\n");
  /** What `task ci` ran, as the tasks it was given. */
  const run = (all = false, fail?: string) => {
    const ran: string[] = [];
    ci({ dir, all, say: () => {}, run: (task) => (ran.push(task.join(" ")), task[0] === fail ? 1 : 0) });
    return ran;
  };
  return { dir, write, run };
}

test("the first run runs everything, and the next runs nothing", () => {
  const { run } = repository();
  expect(run()).toEqual(["ci:static", "acceptance"]);
  expect(run()).toEqual([]);
});

test("a file that is not committed counts, changed or new", () => {
  const { write, run } = repository();
  run();
  write("src/operations/get_thing_v0.ts", "export const a = 2;\n");
  expect(run()).toEqual(["ci:static", "acceptance"]);
  write("src/operations/list_things_v0.ts", "export const b = 1;\n");
  expect(run()).toEqual(["ci:static", "acceptance"]);
});

test("each part runs again only for what it reads", () => {
  const { write, run } = repository();
  run();
  write("README.md", "# The API\n");
  expect(run()).toEqual([]);
  write("test/thing.test.ts", "// another test\n");
  expect(run()).toEqual(["ci:static"]);
  write("steps/given.ts", "// another step\n");
  expect(run()).toEqual(["ci:static", "acceptance FUZZ=apart"]);
});

test("a part that failed runs again, and what follows it was not run", () => {
  const { run } = repository();
  expect(run(false, "ci:static")).toEqual(["ci:static"]);
  expect(run(false, "acceptance")).toEqual(["ci:static", "acceptance"]);
  expect(run()).toEqual(["acceptance"]);
  expect(run()).toEqual([]);
});

test("a file changed while a part ran leaves it to run again", () => {
  const { dir, write } = repository();
  const ran: string[] = [];
  const run = (change: boolean) => ci({ dir, say: () => {}, run: (task) => (ran.push(task.join(" ")), change && task[0] === "ci:static" && write("src/operations/get_thing_v0.ts", "export const a = 3;\n"), 0) });
  run(true);
  ran.length = 0;
  run(false);
  expect(ran).toEqual(["ci:static", "acceptance"]);
});

test("task ci:all runs everything whatever has passed", () => {
  const { run } = repository();
  run();
  expect(run(true)).toEqual(["ci:static", "acceptance"]);
});

test("the fuzz run alone is its own task, and an ignored file is not read", () => {
  expect(tasks(["fuzz"])).toEqual([{ parts: ["fuzz"], task: ["contract:fuzz"] }]);
  const { dir, write } = repository();
  write(".local/emulator.log", "noise\n");
  expect(tree(dir).some((line) => line.endsWith("\t.local/emulator.log"))).toBe(false);
  rmSync(dir, { recursive: true, force: true });
});
