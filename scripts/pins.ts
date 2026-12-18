// Gate: every dependency is at one exact version, with a lock beside it where
// its ecosystem has one, and nothing is fetched by name alone when a task runs.
// A range, a floating tag or a download at run time is a dependency that can
// change with no commit - which is how a compromised release arrives.
//
//   node scripts/pins.ts    list every dependency that is not pinned, and fail
//
// What it reads: package.json (and .npmrc), mise.toml, pyproject.toml, the
// Terraform providers, the workflows and the Dockerfiles, and the commands of
// the tasks, scripts and hooks. Renovate proposes each next version
// (renovate.json); Dependabot the security fixes.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";

const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const COMMIT = /^[0-9a-f]{40}$/;

type Json = Record<string, unknown>;

/** The ranges in a package.json: every dependency and override is one exact version. */
export function npmProblems(path: string, text: string): string[] {
  const manifest = JSON.parse(text) as Json;
  const problems: string[] = [];
  const walk = (group: string, entries: unknown) => {
    for (const [name, version] of Object.entries((entries ?? {}) as Json)) {
      if (typeof version === "object" && version !== null) walk(`${group} > ${name}`, version);
      else if (!EXACT.test(String(version))) problems.push(`${path}: ${group} ${name} is "${version}" - an exact version, as package-lock.json has it`);
    }
  };
  for (const group of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "overrides"]) walk(group, manifest[group]);
  return problems;
}

/** The tools of mise.toml: each at an exact version. */
export function miseProblems(path: string, text: string): string[] {
  const problems: string[] = [];
  let tools = false;
  for (const line of text.split("\n")) {
    const section = line.match(/^\s*\[([^\]]+)\]/);
    if (section) tools = (section[1] ?? "").trim() === "tools";
    const entry = tools ? line.match(/^\s*("[^"]+"|[\w.:/-]+)\s*=\s*(.+)$/) : null;
    if (!entry) continue;
    const name = (entry[1] ?? "").replace(/"/g, "");
    const value = entry[2] ?? "";
    const version = value.match(/^"([^"]*)"/)?.[1] ?? value.match(/version\s*=\s*"([^"]*)"/)?.[1];
    if (!version || !EXACT.test(version)) problems.push(`${path}: ${name} is ${version ? `"${version}"` : "at no version"} - an exact version (major.minor.patch)`);
  }
  return problems;
}

/** The dependencies of a Python tool project: each `name==version`. */
export function pythonProblems(path: string, text: string): string[] {
  // The list ends at the first ] outside a quoted requirement: an extra, name[extra], has one inside.
  const list = text.match(/^\s*dependencies\s*=\s*\[((?:"[^"]*"|[^\]"])*)\]/m)?.[1] ?? "";
  return [...list.matchAll(/"([^"]+)"/g)]
    .map((match) => match[1] ?? "")
    .filter((requirement) => !/^[A-Za-z0-9._-]+(\[[^\]]+\])?==\d[\w.]*$/.test(requirement))
    .map((requirement) => `${path}: "${requirement}" - name==version, with uv.lock recording the rest`);
}

/** The providers a Terraform file requires: each at an exact version. */
export function terraformProblems(path: string, text: string): string[] {
  const block = text.match(/required_providers\s*\{([\s\S]*?)\n\s*\}\s*\n\s*\}/)?.[1] ?? text.match(/required_providers\s*\{([\s\S]*)/)?.[1];
  if (!block) return [];
  const problems: string[] = [];
  for (const provider of block.matchAll(/source\s*=\s*"([^"]+)"([^}]*)/g)) {
    const version = (provider[2] ?? "").match(/version\s*=\s*"([^"]*)"/)?.[1];
    if (!version || !EXACT.test(version.replace(/^=\s*/, ""))) problems.push(`${path}: provider ${provider[1]} is ${version ? `"${version}"` : "at no version"} - the exact version .terraform.lock.hcl records`);
  }
  return problems;
}

/** A workflow: actions by commit, a named runner image, and mise itself at a version. */
export function workflowProblems(path: string, text: string): string[] {
  const workflow = parse(text) as { jobs?: Record<string, { "runs-on"?: unknown; uses?: string; steps?: { uses?: string; with?: Json }[] }> };
  const problems: string[] = [];
  const action = (where: string, uses: string) => {
    if (uses.startsWith("./")) return;
    const [name, ref] = uses.split("@");
    if (!COMMIT.test(ref ?? "")) problems.push(`${path}: ${where} uses ${name}@${ref ?? ""} - the full commit of the release, the tag as a comment`);
  };
  for (const [id, job] of Object.entries(workflow.jobs ?? {})) {
    if (/latest/.test(JSON.stringify(job["runs-on"] ?? ""))) problems.push(`${path}: job ${id} runs on ${JSON.stringify(job["runs-on"])} - a named image (ubuntu-24.04), which moves only in a commit`);
    if (job.uses) action(`job ${id}`, job.uses);
    for (const step of job.steps ?? []) {
      if (!step.uses) continue;
      action(`job ${id}`, step.uses);
      if (step.uses.startsWith("jdx/mise-action@") && !/^\d+\.\d+\.\d+$/.test(String(step.with?.version ?? ""))) problems.push(`${path}: job ${id} installs mise at no version - with: version: <exact>`);
    }
  }
  return problems;
}

/** A Dockerfile: every image it builds from is named by digest. */
export function dockerProblems(path: string, text: string): string[] {
  const stages = new Set<string>();
  const problems: string[] = [];
  for (const line of text.split("\n")) {
    const from = line.match(/^\s*FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i);
    if (!from) continue;
    const image = from[1] ?? "";
    if (image !== "scratch" && !stages.has(image) && !/@sha256:[0-9a-f]{64}$/.test(image)) problems.push(`${path}: FROM ${image} - by digest (image:tag@sha256:...)`);
    if (from[2]) stages.add(from[2]);
  }
  return problems;
}

// A command that fetches a dependency by name when it runs, outside every lock.
const FETCHES: [RegExp, string][] = [
  [/\bnpx\s+(--yes|-y)\b/, "npx --yes fetches a package when it runs - a package of its own under tools/, installed with npm ci"],
  [/\buvx\b|\buv\s+tool\s+(run|install)\b/, "uvx resolves what a tool depends on when it runs - a project under tools/ with a uv.lock, run with uv run --project tools/<name> --locked"],
  [/\bpipx?\s+install\b/, "pip install resolves when it runs - a project under tools/ with a uv.lock"],
  [/\bnpm\s+(install|i|add)\b(?![^\n]*--package-lock-only)/, "npm install may change what is installed - npm ci installs the lock"],
  [/\b(go\s+install|cargo\s+install|gem\s+install|brew\s+install)\b/, "installs the newest release when it runs - a tool in mise.toml, at an exact version"],
];

/** The commands of a task file, script or hook: none fetches outside a lock, and uv runs from one. */
export function commandProblems(path: string, text: string): string[] {
  const problems: string[] = [];
  text.split("\n").forEach((line, index) => {
    if (/^\s*(#|\/\/)/.test(line)) return;
    for (const [pattern, why] of FETCHES) if (pattern.test(line)) problems.push(`${path}:${index + 1}: ${why}`);
    if (/\buv["',\s\[]+run\b/.test(line) && !/--(locked|frozen)\b/.test(line)) problems.push(`${path}:${index + 1}: uv run without --locked may resolve again - uv run --project tools/<name> --locked`);
  });
  return problems;
}

function main(): void {
  const listed = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" });
  if (listed.status !== 0) throw new Error(`pins:check - git ls-files failed: ${listed.stderr}`);
  // The worked examples are copied into a repository of their own to be run; a skill is another project's text.
  const files = listed.stdout.split("\n").filter((path) => path && existsSync(path) && !/^(examples|\.claude\/skills|docs)\//.test(path));
  const read = (path: string) => readFileSync(path, "utf8");
  const beside = (path: string, lock: string, why: string) => (files.includes(join(dirname(path), lock)) ? [] : [`${path}: no ${lock} beside it - ${why}`]);
  const problems: string[] = [];
  const counted = { npm: 0, mise: 0, python: 0, terraform: 0, workflows: 0, images: 0 };

  for (const path of files) {
    const name = path.split("/").pop()!;
    if (name === "package.json") {
      counted.npm++;
      problems.push(...npmProblems(path, read(path)), ...beside(path, "package-lock.json", "npm ci installs what the lock records, by hash"));
    } else if (name === "mise.toml") {
      counted.mise++;
      problems.push(...miseProblems(path, read(path)));
    } else if (name === "pyproject.toml") {
      counted.python++;
      problems.push(...pythonProblems(path, read(path)), ...beside(path, "uv.lock", "uv run --locked installs what the lock records, by hash"));
    } else if (name.endsWith(".tf")) {
      const found = terraformProblems(path, read(path));
      problems.push(...found);
      if (/required_providers/.test(read(path))) {
        counted.terraform++;
        // The emulator's gap fixtures are applied with infra's providers and its lock (tools/emulator/lib.ts).
        if (!path.startsWith("tools/emulator/terraform/")) problems.push(...beside(path, ".terraform.lock.hcl", "terraform init installs what the lock records, by hash"));
      }
    } else if (/^\.github\/workflows\/.+\.ya?ml$/.test(path)) {
      counted.workflows++;
      problems.push(...workflowProblems(path, read(path)));
    } else if (/(^|[./])Dockerfile$|^Dockerfile\./.test(name)) {
      counted.images++;
      problems.push(...dockerProblems(path, read(path)));
    }
    // This script and its test name the commands they look for.
    if (/^(Taskfile(\.api)?\.yml|\.githooks\/.+|\.github\/workflows\/.+|(scripts|local|tools\/emulator)\/[^/]+\.(ts|mjs|sh))$/.test(path) && path !== "scripts/pins.ts") problems.push(...commandProblems(path, read(path)));
  }
  if (!files.includes(".npmrc") || !/^\s*save-exact\s*=\s*true\s*$/m.test(read(".npmrc"))) problems.push(".npmrc: save-exact=true is not set - so a dependency is added at the exact version installed");

  if (problems.length > 0) {
    console.error(`pins:check failed - ${problems.length} ${problems.length === 1 ? "dependency is" : "dependencies are"} not pinned:\n${problems.map((problem) => `  ${problem}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`pins:check ok - exact versions and locks: ${counted.npm} npm packages, the tools of mise.toml, ${counted.python} Python tool projects, ${counted.terraform} Terraform configurations, ${counted.workflows} workflows by commit, images by digest (${counted.images}); nothing fetched by name when a task runs`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
