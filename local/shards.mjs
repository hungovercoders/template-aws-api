#!/usr/bin/env node
// The acceptance run, shared out so that it takes the time of its longest part
// and not the sum of them: the scenarios in SHARDS parts and the fuzz run, all
// at once, each against a stack of its own - an AWS Emulator on a port of its
// own, infra/ applied to it, its records in a directory of its own
// (.local/shard-<n>, .local/fuzz). Nothing is shared, so a scenario still
// starts from an empty table and sees only its own events and its own rate
// limit; every scenario and every check runs exactly as it does on one stack.
// When they are done, what the parts recorded is put together in .local/ for
// the gates that hold the whole run to the contract (responses:check and the
// components' own).
//   node local/shards.mjs               the scenarios in as many parts as the machine has room for, and the fuzz run
//   SHARDS=4                            the scenarios in 4 parts, whatever the machine. Stacks that outnumber its cores
//                                       slow each other, and two requests a scenario sends "at once" then stop overlapping
//   FUZZ=apart                          leave the fuzz run out: something else runs it (CI, as a job of its own)
//   node local/shards.mjs gather <dir>  put together what parts run elsewhere recorded, a directory each under <dir>
// With AWS_ENDPOINT_URL set there is one endpoint and so one stack: the parts run on it one after another.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

// A stack keeps about two cores busy: the emulator and the Lambdas it runs, and what calls them.
const shards = Number(process.env.SHARDS || Math.max(1, Math.min(4, Math.ceil(availableParallelism() / 2))));
if (!Number.isInteger(shards) || shards < 1) {
  console.error(`SHARDS is ${process.env.SHARDS}; it is how many parts the scenarios run in, 1 or more`);
  process.exit(1);
}
const fuzz = process.env.FUZZ !== "apart";
const RECORDS = ["responses-answered.json", "events-published.json", "messages-delivered.json"];
const stack = ["local/stack.mjs", "--", "task"];
// What each stack is held to while it is up: the scenarios, then what the components test on the stack itself.
const scenarios = ["features:run", "component:stack"];

// What the scenarios recorded, put together: the gates that follow read it as one run's.
function gather(dirs) {
  const landed = (name) => /^data-landed\.v\d+\.json$/.test(name);
  const recorded = new Set([...RECORDS, ...dirs.flatMap((dir) => (existsSync(dir) ? readdirSync(dir).filter(landed) : []))]);
  for (const name of readdirSync(".local")) if (landed(name)) rmSync(join(".local", name), { force: true });
  for (const record of recorded) {
    const found = dirs.map((dir) => join(dir, record)).filter((path) => existsSync(path));
    rmSync(join(".local", record), { force: true });
    if (found.length > 0) writeFileSync(join(".local", record), JSON.stringify([...new Set(found.flatMap((path) => JSON.parse(readFileSync(path, "utf8"))))].sort(), null, 2) + "\n");
  }
}

mkdirSync(".local", { recursive: true });
// CI runs each part as a job of its own (task acceptance:part) and brings what they recorded here.
if (process.argv[2] === "gather") {
  const from = process.argv[3] ?? "";
  const dirs = existsSync(from) ? readdirSync(from).map((name) => join(from, name)) : [];
  if (dirs.length === 0) {
    console.error(`gather: nothing was recorded in ${from || "(no directory given)"} - each part of the scenarios leaves its records in a directory of its own there`);
    process.exit(1);
  }
  gather(dirs);
  console.log(`gathered what ${dirs.length} parts of the scenarios recorded into .local/`);
  process.exit(0);
}
for (const name of readdirSync(".local")) if (/^(shard-\d+|fuzz)$/.test(name)) rmSync(join(".local", name), { recursive: true, force: true });

if (process.env.AWS_ENDPOINT_URL) {
  const run = spawnSync(process.execPath, [...stack, ...scenarios, ...(fuzz ? ["contract:fuzz:run"] : [])], { stdio: "inherit" });
  process.exit(run.status ?? 1);
}

// Each stack would otherwise fetch the providers for itself, into the same place at the same moment.
if (!existsSync(join("infra", ".terraform", "providers"))) {
  const init = spawnSync("terraform", ["-chdir=infra", "init", "-input=false", "-no-color"], { stdio: "inherit" });
  if (init.status !== 0) process.exit(init.status ?? 1);
}

const base = Number(process.env.EMULATOR_PORT ?? 9297);
const parts = [
  ...Array.from({ length: shards }, (_, index) => ({
    name: shards === 1 ? "scenarios" : `scenarios ${index + 1}/${shards}`,
    dir: join(".local", `shard-${index + 1}`),
    env: shards === 1 ? {} : { SHARD: `${index + 1}/${shards}` },
    tasks: scenarios,
  })),
  ...(fuzz ? [{ name: "fuzz", dir: join(".local", "fuzz"), env: {}, tasks: ["contract:fuzz:run"] }] : []),
];

const children = [];
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => children.forEach((child) => child.kill(signal)));

const results = await Promise.all(
  parts.map(
    (part, index) =>
      new Promise((resolve) => {
        const began = Date.now();
        // A port above the one `task dev` uses, so a stack kept up for exploring is left alone.
        const child = spawn(process.execPath, [...stack, ...part.tasks], {
          env: { ...process.env, ...part.env, LOCAL_DIR: part.dir, EMULATOR_PORT: String(base + 1 + index) },
          stdio: ["ignore", "pipe", "pipe"],
        });
        children.push(child);
        // Every line says which part wrote it: they all write at once.
        for (const [stream, out] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
          createInterface({ input: stream }).on("line", (line) => out.write(`[${part.name}] ${line}\n`));
        }
        child.on("error", (error) => resolve({ part, status: 1, seconds: 0, error: error.message }));
        child.on("exit", (code, signal) => resolve({ part, status: code ?? (signal ? 1 : 0), seconds: Math.round((Date.now() - began) / 1000) }));
      }),
  ),
);

gather(parts.map((part) => part.dir));

console.log("");
for (const { part, status, seconds, error } of results) console.log(`${status === 0 ? "ok    " : "FAILED"}  ${part.name} (${seconds}s)${error ? ` - ${error}` : status === 0 ? "" : ` - see the lines marked [${part.name}] above, and ${part.dir}/emulator.log`}`);
process.exit(results.some((result) => result.status !== 0) ? 1 : 0);
