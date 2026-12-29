// An API that is one service of a system does not write its spec here. The
// spec is in the system's spec repository (a sysspec suite), which releases
// each service as a tag <service>/v<version>; this repository builds one of
// those releases. contracts.lock says which - the tag, and the commit the tag
// named when it was pinned - and specs/ is then that release: fetched, read-only
// and never committed. With no contracts.lock nothing here applies, and specs/
// is this repository's own.
//   node scripts/spec-pin.ts pin <service>[@<version>] --repo <owner>/<repo>   pin a release (the newest, or the one named)
//   node scripts/spec-pin.ts pin [@<version>]                                  move the pin there is
//   node scripts/spec-pin.ts fetch         specs/ from the pin
//   node scripts/spec-pin.ts check         gate: specs/ is the pinned release, unedited, and the tag still names its commit
//   node scripts/spec-pin.ts status        exit 0 when the pinned release is the one fetched, or there is no pin
//   node scripts/spec-pin.ts own [--refuse] <what> -- <command>   run a command that is only the spec's owner's to run
// The lock and what is fetched are sysspec's own (`sysspec pin`, `sysspec fetch`):
// either tool writes the one and makes the other. Nothing is imported that needs
// installing: this runs before `npm ci`, and in the deploy job, which installs nothing.
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, lstatSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const LOCK = "contracts.lock";
/** The release as sysspec lays it out: specs/<service>/ and mocks/ of the spec repository, at the pinned commit. */
export const FETCHED = ".contracts";
export const SPECS = "specs";

export type Pin = { repo: string; service: string; version: string; sha: string; client?: string };

class Problem extends Error {}
const stop = (message: string): never => {
  throw new Problem(message);
};

const git = (cwd: string, ...args: string[]) => spawnSync("git", args, { cwd, encoding: "utf8" });
const must = (cwd: string, ...args: string[]): string => {
  const result = git(cwd, ...args);
  if (result.status !== 0) stop(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  return result.stdout;
};

const tagOf = (pin: Pick<Pin, "service" | "version">) => `${pin.service}/v${pin.version}`;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const newest = (a: string, b: string) => {
  const [x, y] = [a, b].map((version) => version.split(".").map(Number));
  return y![0]! - x![0]! || y![1]! - x![1]! || y![2]! - x![2]!;
};

/** `owner/repo` is GitHub's; a URL is used as given, and a directory by its full path - git runs inside .contracts/. */
export function repoUrl(repo: string): string {
  if (existsSync(repo) && statSync(repo).isDirectory()) return resolve(repo);
  return /^[\w.-]+\/[\w.-]+$/.test(repo) ? `https://github.com/${repo}` : repo;
}

/** contracts.lock as sysspec writes it for one service; undefined when there is none. */
export function readLock(dir = "."): Pin | undefined {
  const path = join(dir, LOCK);
  if (!existsSync(path)) return undefined;
  const text = readFileSync(path, "utf8");
  if (/^pins:/m.test(text)) stop(`${LOCK} pins several releases: an API is built from one service's - pin that service alone (task spec:pin -- <service> --repo <owner>/<repo>)`);
  const value = (key: string) => new RegExp(`^${key}:[ \\t]*(\\S+)[ \\t]*$`, "m").exec(text)?.[1];
  const [repo, version, sha, client] = [value("repo"), value("version"), value("sha"), value("client")];
  const tag = /^([a-z0-9][a-z0-9-]*)\/v(.+)$/.exec(version ?? "");
  if (!repo) stop(`${LOCK} names no repo: - the spec repository the release is in (task spec:pin -- <service> --repo <owner>/<repo>)`);
  if (!tag || !SEMVER.test(tag[2]!)) stop(`${LOCK}: version is ${version ?? "missing"} - it is a release tag of the spec repository, <service>/v<major>.<minor>.<patch>`);
  if (!sha || !/^[0-9a-f]{40}$/.test(sha)) stop(`${LOCK}: sha is ${sha ?? "missing"} - it is the full commit the tag names`);
  return { repo: repo!, service: tag![1]!, version: tag![2]!, sha: sha!, ...(client ? { client } : {}) };
}

export const lockText = (pin: Pin) =>
  `# contract pin - version is the spec repo's release tag, sha its commit\nrepo: ${pin.repo}\n${pin.client ? `client: ${pin.client}\n` : ""}version: ${tagOf(pin)}\nsha: ${pin.sha}\n`;

/** The releases of a service in the spec repository: version -> the commit its tag names (an annotated tag's own commit). */
export function releases(repo: string, service: string): Map<string, string> {
  const listed = git(".", "ls-remote", "--tags", repoUrl(repo), `refs/tags/${service}/v*`);
  if (listed.status !== 0) stop(`cannot list the tags of ${repoUrl(repo)}: ${listed.stderr.trim()}`);
  const [tags, peeled] = [new Map<string, string>(), new Map<string, string>()];
  for (const line of listed.stdout.split("\n")) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (!sha || !ref) continue;
    const version = ref.replace(/\^\{\}$/, "").slice(`refs/tags/${service}/v`.length);
    if (SEMVER.test(version)) (ref.endsWith("^{}") ? peeled : tags).set(version, sha);
  }
  for (const [version, sha] of peeled) tags.set(version, sha);
  return tags;
}

function writable(path: string, yes: boolean): void {
  if (!existsSync(path)) return;
  const walk = (entry: string): void => {
    const found = lstatSync(entry);
    if (found.isSymbolicLink()) return;
    if (!found.isDirectory()) return chmodSync(entry, yes ? 0o644 : 0o444);
    // A directory is opened before what is in it can change, and closed after.
    if (yes) chmodSync(entry, 0o755);
    for (const name of readdirSync(entry)) walk(join(entry, name));
    if (!yes) chmodSync(entry, 0o555);
  };
  walk(path);
}

/** Every file under a directory, by its path within it. */
function files(dir: string, within = ""): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(join(dir, within), { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? files(dir, join(within, entry.name)) : [join(within, entry.name)]))
    .sort();
}

/** The files git has of specs/ - none, once the spec is pinned. */
const committed = (dir: string): string[] => git(dir, "ls-files", "--", SPECS).stdout.split("\n").filter(Boolean);

/** Whether the pinned commit is the one fetched, and specs/ was made from it. Says nothing of whether specs/ was edited since. */
export function isFetched(pin: Pin, dir = "."): boolean {
  const fetched = join(dir, FETCHED);
  const head = existsSync(join(fetched, ".git")) ? git(fetched, "rev-parse", "HEAD").stdout.trim() : "";
  return head === pin.sha && existsSync(join(fetched, "specs", pin.service)) && existsSync(join(dir, SPECS));
}

/** What stops specs/ being the pinned release as it stands: nothing, when it is. */
export function stale(pin: Pin, dir = "."): string[] {
  const fetched = join(dir, FETCHED);
  const from = join(fetched, "specs", pin.service);
  if (!isFetched(pin, dir)) return [`${tagOf(pin)} (${pin.sha.slice(0, 12)}) is not fetched`];
  // The fetch is a checkout of the pinned commit: what git says of it is what was released.
  const edited = git(fetched, "status", "--porcelain", "--", "specs").stdout.split("\n").filter(Boolean);
  if (edited.length > 0) return [`${FETCHED}/ is not the release as it was fetched (${edited.map((line) => line.slice(3)).join(", ")})`];
  const [released, here] = [files(from), files(join(dir, SPECS))];
  return [
    ...released.filter((path) => !here.includes(path)).map((path) => `${SPECS}/${path} is missing`),
    ...here.filter((path) => !released.includes(path)).map((path) => `${SPECS}/${path} is not in the release`),
    ...released.filter((path) => here.includes(path) && !readFileSync(join(from, path)).equals(readFileSync(join(dir, SPECS, path)))).map((path) => `${SPECS}/${path} differs from the release`),
  ];
}

/** specs/ from the pin: the release as sysspec fetches it into .contracts/, and the service's part of it as specs/. */
export function fetch(pin: Pin, dir = "."): void {
  const tracked = committed(dir);
  if (tracked.length > 0) stop(`${SPECS}/ is committed here (${tracked.length} files) and ${LOCK} pins it: it is one or the other - task spec:pin takes ${SPECS}/ out of git, and the pinned release takes its place`);
  const fetched = join(dir, FETCHED);
  writable(fetched, true);
  rmSync(fetched, { recursive: true, force: true });
  must(dir, "init", "-q", FETCHED);
  must(fetched, "remote", "add", "origin", repoUrl(pin.repo));
  must(fetched, "sparse-checkout", "set", "--no-cone", `/specs/${pin.service}/`, "/mocks/", ...(pin.client ? [`/specs/${pin.client}/`] : []));
  must(fetched, "fetch", "-q", "--depth", "1", "origin", pin.sha);
  must(fetched, "-c", "advice.detachedHead=false", "checkout", "-q", "FETCH_HEAD");
  const from = join(fetched, "specs", pin.service);
  if (!existsSync(join(from, "service.yaml"))) stop(`${tagOf(pin)} has no specs/${pin.service}/service.yaml: ${pin.sha.slice(0, 12)} of ${pin.repo} is not a release of ${pin.service}`);
  writable(join(fetched, "specs"), false);
  const specs = join(dir, SPECS);
  writable(specs, true);
  rmSync(specs, { recursive: true, force: true });
  cpSync(from, specs, { recursive: true });
  writable(specs, false);
}

/** Pin a release: the newest of the service, or the version named. Takes specs/ out of git the first time, and fetches. */
export function pin(target: string | undefined, repoFlag: string | undefined, dir = "."): Pin {
  const lock = readLock(dir);
  const [name, wanted] = (target ?? "").split("@") as [string, string | undefined];
  const service = name || lock?.service;
  const repo = repoFlag ?? lock?.repo;
  if (!service || !repo) return stop(`which release? task spec:pin -- <service>[@<version>] --repo <owner>/<repo> - the service, and the spec repository that releases it`);
  const found = releases(repo, service);
  if (found.size === 0) stop(`${repoUrl(repo)} has no release of ${service} (a tag ${service}/v<version>): a service is released when its spec is merged there`);
  const version = wanted ?? [...found.keys()].sort(newest)[0]!;
  const sha = found.get(version);
  if (!sha) return stop(`${repoUrl(repo)} has no ${service}/v${version}; it has ${[...found.keys()].sort(newest).join(", ")}`);
  const pinned: Pin = { repo, service, version, sha, ...(lock?.client && lock.service === service ? { client: lock.client } : {}) };

  // The first pin replaces a spec that was written here. What is committed is in the history; what is not would be lost.
  if (committed(dir).length > 0) {
    const unsaved = git(dir, "status", "--porcelain", "--", SPECS).stdout.trim();
    if (unsaved) stop(`${SPECS}/ has changes that are not committed, and the pinned release would replace them:\n${unsaved}\nCommit or discard them, then pin again.`);
    must(dir, "rm", "-r", "-q", "--cached", "--", SPECS);
  }
  const ignore = join(dir, ".gitignore");
  const ignored = existsSync(ignore) ? readFileSync(ignore, "utf8") : "";
  const lines = ignored.split("\n").map((line) => line.trim().replace(/^\//, ""));
  const missing = [`/${SPECS}/`, `/${FETCHED}/`].filter((line) => !lines.includes(line.slice(1)));
  if (missing.length > 0) writeFileSync(ignore, `${ignored}${ignored === "" || ignored.endsWith("\n") ? "" : "\n"}${missing.join("\n")}\n`);
  writeFileSync(join(dir, LOCK), lockText(pinned));
  fetch(pinned, dir);
  return pinned;
}

/** What `task spec:pin:check` refuses. */
export function problems(pinned: Pin, dir = "."): string[] {
  const where = `it is written in ${pinned.repo} - change it there, then move the pin (task spec:pin)`;
  const tracked = committed(dir);
  if (tracked.length > 0) return [`${SPECS}/ is committed here (${tracked.length} files) and ${LOCK} pins it: it is one or the other - task spec:pin takes ${SPECS}/ out of git`];
  const differs = stale(pinned, dir);
  if (differs.length > 0) return [...differs, differs[0]!.endsWith("is not fetched") ? "run task spec:fetch" : `${SPECS}/ is the pinned release and is never edited here: ${where}; task spec:fetch puts it back`];
  const named = releases(pinned.repo, pinned.service).get(pinned.version);
  if (!named) return [`${repoUrl(pinned.repo)} no longer has the tag ${tagOf(pinned)}: pin a release it has (task spec:pin)`];
  if (named !== pinned.sha) return [`${tagOf(pinned)} now names ${named.slice(0, 12)}, and ${LOCK} pins ${pinned.sha.slice(0, 12)}: the tag was moved after it was pinned - pin again (task spec:pin) once you know why`];
  return [];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  try {
    const lock = readLock();
    const what = lock && `${SPECS}/ is ${tagOf(lock)} of ${lock.repo}, pinned by ${LOCK}`;
    if (command === "status") {
      // Only a release that is not here is fetched unasked: specs/ edited since is left as it is, for the gate to refuse.
      process.exit(!lock || (committed(".").length === 0 && isFetched(lock)) ? 0 : 1);
    } else if (command === "fetch") {
      if (!lock) console.log(`spec:fetch - there is no ${LOCK}: ${SPECS}/ is this repository's own`);
      else {
        fetch(lock);
        console.log(`spec:fetch ok - ${what} (${lock.sha.slice(0, 12)}), read-only`);
      }
    } else if (command === "check") {
      if (!lock) console.log(`spec:pin:check ok - there is no ${LOCK}: ${SPECS}/ is this repository's own`);
      else {
        const found = problems(lock);
        if (found.length > 0) stop(`spec:pin:check failed\n${found.map((line) => `  - ${line}`).join("\n")}`);
        console.log(`spec:pin:check ok - ${what} (${lock.sha.slice(0, 12)}), unedited, and the tag still names that commit`);
      }
    } else if (command === "pin") {
      const flag = args.indexOf("--repo");
      const repo = flag === -1 ? undefined : args[flag + 1];
      const target = args.filter((_, index) => flag === -1 || (index !== flag && index !== flag + 1))[0];
      const pinned = pin(target, repo);
      console.log(
        `spec:pin - ${SPECS}/ is now ${tagOf(pinned)} of ${pinned.repo} (${pinned.sha.slice(0, 12)}), read-only and not committed.\n` +
          `Commit ${LOCK} and .gitignore. \`task stage -- spec\` then says whether this template can build that spec as it is released.`,
      );
    } else if (command === "own") {
      const split = args.indexOf("--");
      const [options, run] = [args.slice(0, split), args.slice(split + 1)];
      if (split === -1 || run.length === 0) stop("usage: node scripts/spec-pin.ts own [--refuse] <what> -- <command>");
      const said = options.filter((option) => option !== "--refuse").join(" ");
      if (lock && options.includes("--refuse")) stop(`${said} is not done here: ${what} - it is written in ${lock.repo}; change it there, then move the pin (task spec:pin)`);
      if (lock) console.log(`${said} skipped - ${what}: its versions are held where it is written, and a release is one that passed`);
      else process.exit(spawnSync(run[0]!, run.slice(1), { stdio: "inherit" }).status ?? 1);
    } else {
      stop("usage: node scripts/spec-pin.ts pin|fetch|check|status|own");
    }
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}
