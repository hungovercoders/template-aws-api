// `task ci` on a machine: every gate, as three parts - the gates that need no stack, the scenarios
// and the fuzz run - and a part is not run again while every file it reads is as it was when it
// last passed here. The same rule CI keeps (scripts/ci-plan.mjs), over the files as they are in
// the working tree, committed or not. `task ci:all` runs every part whatever has passed.
//   node scripts/ci-local.ts            CI_ALL=1 runs everything
// A part that passes leaves a marker named for its files in .local/passed/. Nothing that is not a
// file in the repository is counted: after changing a tool outside it, run `task ci:all`.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PARTS, fingerprint } from "./ci-plan.mjs";

export type Part = keyof typeof PARTS;
const NAMES: Record<Part, string> = { static: "the gates that need no stack", scenarios: "the scenarios", fuzz: "the fuzz run" };

/** Every file of the repository as it is now - tracked or not, never an ignored one - as ci-plan reads them: "<mode> <hash> 0\t<path>". */
export function tree(dir = "."): string[] {
  const listed = spawnSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { cwd: dir, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);
  const lines: string[] = [];
  for (const path of [...new Set(listed.stdout.split("\0").filter(Boolean))].sort()) {
    const file = join(dir, path);
    // A file deleted and not yet committed is still listed; it is not there to read.
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat || stat.isDirectory()) continue;
    const content = stat.isSymbolicLink() ? readlinkSync(file) : readFileSync(file);
    lines.push(`${stat.isSymbolicLink() ? "120000" : stat.mode & 0o111 ? "100755" : "100644"} ${createHash("sha256").update(content).digest("hex")} 0\t${path}`);
  }
  return lines;
}

/** Where a part's pass over these files is recorded. */
export const marker = (part: Part, files: string[], dir = ".") => join(dir, ".local", "passed", `${part}-${fingerprint(part, files)}`);

/** The tasks to run for the parts that have to run: the scenarios and the fuzz run share one, on stacks side by side. */
export function tasks(run: Part[]): { parts: Part[]; task: string[] }[] {
  const stack = run.filter((part) => part !== "static");
  return [
    ...(run.includes("static") ? [{ parts: ["static" as Part], task: ["ci:static"] }] : []),
    ...(stack.length === 2 ? [{ parts: stack, task: ["acceptance"] }] : stack[0] === "scenarios" ? [{ parts: stack, task: ["acceptance", "FUZZ=apart"] }] : stack[0] === "fuzz" ? [{ parts: stack, task: ["contract:fuzz"] }] : []),
  ];
}

/**
 * Run what has to run, in order, stopping at the first that fails. A part is marked as passed only
 * if its files are the same after the run as before it: a file changed meanwhile was not tested.
 */
export function ci(options: { dir?: string; all?: boolean; run: (task: string[]) => number; say?: (line: string) => void }): number {
  const { dir = ".", all = false, run, say = console.log } = options;
  const before = tree(dir);
  const due = (Object.keys(PARTS) as Part[]).filter((part) => {
    const passed = !all && existsSync(marker(part, before, dir));
    say(`ci - ${NAMES[part]}: ${passed ? "not run again, every file it reads is as it was when it last passed here (task ci:all runs it)" : "to run"}`);
    return !passed;
  });
  for (const { parts, task } of tasks(due)) {
    const status = run(task);
    if (status !== 0) return status;
    const after = tree(dir);
    for (const part of parts) {
      if (fingerprint(part, after) !== fingerprint(part, before)) {
        say(`ci - ${NAMES[part]} passed, but a file it reads changed while it ran: it runs again next time`);
        continue;
      }
      mkdirSync(join(dir, ".local", "passed"), { recursive: true });
      writeFileSync(marker(part, before, dir), "");
    }
  }
  return 0;
}

if (process.argv[1]?.endsWith("ci-local.ts")) {
  process.exit(ci({ all: Boolean(process.env.CI_ALL), run: (task) => spawnSync("task", task, { stdio: "inherit" }).status ?? 1 }));
}
