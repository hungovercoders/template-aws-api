// An API that builds a release of a system's spec (scripts/spec-pin.ts): contracts.lock names
// the release, and specs/ is then that release - fetched, read-only, never committed.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FETCHED, LOCK, fetch, isFetched, lockText, pin, problems, readLock, releases, stale } from "../scripts/spec-pin.ts";

const dirs: string[] = [];
const temp = (name: string) => {
  const dir = mkdtempSync(join(tmpdir(), `${name}-`));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    // What was fetched is read-only, directories included.
    spawnSync("chmod", ["-R", "u+w", dir]);
    rmSync(dir, { recursive: true, force: true });
  }
});

const git = (cwd: string, ...args: string[]) => {
  const run = spawnSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { cwd, encoding: "utf8" });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr}`);
  return run.stdout.trim();
};
const write = (dir: string, path: string, text: string) => {
  mkdirSync(join(dir, path, ".."), { recursive: true });
  writeFileSync(join(dir, path), text);
};

/** A spec repository with two services, and a release of quotes: quotes/v1.0.0. */
function suite() {
  const dir = temp("suite");
  git(dir, "init", "-q", "-b", "main");
  write(dir, "specs/quotes/service.yaml", "name: quotes\nversion: 1.0.0\n");
  write(dir, "specs/quotes/contracts/openapi.v1.yaml", "openapi: 3.1.0\ninfo: { title: Quotes, version: 1.0.0 }\n");
  write(dir, "specs/quotes/features/quote.feature", "Feature: Quotes\n");
  write(dir, "specs/policies/service.yaml", "name: policies\nversion: 1.0.0\n");
  write(dir, "mocks/quotes.openapi.examples.yaml", "{}\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "quotes 1.0.0");
  git(dir, "tag", "quotes/v1.0.0");
  return dir;
}
/** The next release of quotes in that repository. */
function release(dir: string, version: string) {
  write(dir, "specs/quotes/service.yaml", `name: quotes\nversion: ${version}\n`);
  write(dir, "specs/quotes/contracts/openapi.v1.yaml", `openapi: 3.1.0\ninfo: { title: Quotes, version: ${version} }\n`);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", `quotes ${version}`);
  git(dir, "tag", `quotes/v${version}`);
  return git(dir, "rev-parse", "HEAD");
}
/** A repository made from the template, with the spec it starts with committed. */
function api() {
  const dir = temp("api");
  git(dir, "init", "-q", "-b", "main");
  write(dir, "specs/contracts/openapi.v0.yaml", "openapi: 3.1.0\npaths: {}\n");
  write(dir, ".gitignore", "node_modules/\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "from the template");
  return dir;
}

describe("contracts.lock", () => {
  it("is not needed: with none, specs/ is the repository's own", () => {
    expect(readLock(api())).toBeUndefined();
  });

  it("is read as sysspec writes it, and written the same", () => {
    const dir = temp("lock");
    const text = `# contract pin - version is the spec repo's release tag, sha its commit\nrepo: acme/specs\nversion: quotes/v1.4.0\nsha: ${"a".repeat(40)}\n`;
    writeFileSync(join(dir, LOCK), text);
    const lock = readLock(dir)!;
    expect(lock).toEqual({ repo: "acme/specs", service: "quotes", version: "1.4.0", sha: "a".repeat(40) });
    expect(lockText(lock)).toBe(text);
  });

  it("is refused when it does not name one release by its tag and full commit", () => {
    const dir = temp("lock");
    const lock = (text: string) => {
      writeFileSync(join(dir, LOCK), text);
      return () => readLock(dir);
    };
    expect(lock(`repo: acme/specs\nversion: quotes\nsha: ${"a".repeat(40)}\n`)).toThrow(/release tag/);
    expect(lock("repo: acme/specs\nversion: quotes/v1.0.0\nsha: abc1234\n")).toThrow(/full commit/);
    expect(lock(`version: quotes/v1.0.0\nsha: ${"a".repeat(40)}\n`)).toThrow(/names no repo/);
    expect(lock(`repo: acme/specs\npins:\n  - version: quotes/v1.0.0\n    sha: ${"a".repeat(40)}\n`)).toThrow(/pins several/);
  });
});

describe("task spec:pin", () => {
  it("pins the newest release, takes the spec that was here out of git and puts the release in its place", () => {
    const [specs, dir] = [suite(), api()];
    const sha = release(specs, "1.1.0");
    const pinned = pin("quotes", specs, dir);
    expect(pinned).toEqual({ repo: specs, service: "quotes", version: "1.1.0", sha });
    expect(readFileSync(join(dir, LOCK), "utf8")).toBe(lockText(pinned));
    expect(git(dir, "ls-files", "--", "specs")).toBe("");
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe("node_modules/\n/specs/\n/.contracts/\n");
    expect(existsSync(join(dir, "specs/contracts/openapi.v0.yaml"))).toBe(false);
    expect(readFileSync(join(dir, "specs/contracts/openapi.v1.yaml"), "utf8")).toContain("version: 1.1.0");
    expect(existsSync(join(dir, "specs/features/quote.feature"))).toBe(true);
    // Only the pinned service, and the mocks, are fetched; nothing of it can be written.
    expect(existsSync(join(dir, FETCHED, "specs/policies"))).toBe(false);
    expect(existsSync(join(dir, FETCHED, "mocks/quotes.openapi.examples.yaml"))).toBe(true);
    expect(statSync(join(dir, "specs/contracts/openapi.v1.yaml")).mode & 0o222).toBe(0);
    expect(git(dir, "status", "--porcelain", "--", "specs", FETCHED)).toBe("D  specs/contracts/openapi.v0.yaml");
  });

  it("pins the release named, and moves a pin that is there", () => {
    const [specs, dir] = [suite(), api()];
    const first = git(specs, "rev-parse", "HEAD");
    const second = release(specs, "1.1.0");
    expect(pin("quotes@1.0.0", specs, dir).sha).toBe(first);
    expect(readFileSync(join(dir, "specs/contracts/openapi.v1.yaml"), "utf8")).toContain("version: 1.0.0");
    expect(pin(undefined, undefined, dir)).toEqual({ repo: specs, service: "quotes", version: "1.1.0", sha: second });
    expect(readFileSync(join(dir, "specs/contracts/openapi.v1.yaml"), "utf8")).toContain("version: 1.1.0");
    expect(pin("@1.0.0", undefined, dir).sha).toBe(first);
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe("node_modules/\n/specs/\n/.contracts/\n");
  });

  it("leaves a .gitignore that already keeps the fetch out as it is, but for specs/", () => {
    const [specs, dir] = [suite(), api()];
    writeFileSync(join(dir, ".gitignore"), "node_modules/\n.contracts/");
    git(dir, "commit", "-q", "-am", "as the template has it");
    pin("quotes", specs, dir);
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toBe("node_modules/\n.contracts/\n/specs/\n");
  });

  it("refuses a release the spec repository does not have, and says which it has", () => {
    const [specs, dir] = [suite(), api()];
    expect(() => pin("quotes@2.0.0", specs, dir)).toThrow(/has no quotes\/v2\.0\.0; it has 1\.0\.0/);
    expect(() => pin("claims", specs, dir)).toThrow(/has no release of claims/);
    expect(() => pin(undefined, undefined, dir)).toThrow(/which release\?/);
    expect(existsSync(join(dir, LOCK))).toBe(false);
  });

  it("does not replace a spec with changes that are not committed", () => {
    const [specs, dir] = [suite(), api()];
    writeFileSync(join(dir, "specs/contracts/openapi.v0.yaml"), "openapi: 3.1.0\npaths: { /v0/things: {} }\n");
    expect(() => pin("quotes", specs, dir)).toThrow(/not committed/);
    expect(readFileSync(join(dir, "specs/contracts/openapi.v0.yaml"), "utf8")).toContain("/v0/things");
    expect(existsSync(join(dir, LOCK))).toBe(false);
  });

  it("reads an annotated tag as the commit it names", () => {
    const specs = suite();
    write(specs, "specs/quotes/service.yaml", "name: quotes\nversion: 1.2.0\n");
    git(specs, "add", "-A");
    git(specs, "commit", "-q", "-m", "quotes 1.2.0");
    git(specs, "tag", "-a", "quotes/v1.2.0", "-m", "quotes 1.2.0");
    expect(releases(specs, "quotes").get("1.2.0")).toBe(git(specs, "rev-parse", "HEAD"));
  });
});

describe("task spec:fetch and spec:pin:check", () => {
  it("a lock written elsewhere is not fetched over a spec that is committed here", () => {
    const [specs, dir] = [suite(), api()];
    const lock = { repo: specs, service: "quotes", version: "1.0.0", sha: git(specs, "rev-parse", "HEAD") };
    writeFileSync(join(dir, LOCK), lockText(lock));
    expect(() => fetch(lock, dir)).toThrow(/is committed here/);
    expect(problems(lock, dir)[0]).toMatch(/is committed here/);
    expect(existsSync(join(dir, "specs/contracts/openapi.v0.yaml"))).toBe(true);
  });

  it("a fresh clone has nothing fetched; once fetched, the gate passes", () => {
    const [specs, dir] = [suite(), api()];
    const pinned = pin("quotes", specs, dir);
    spawnSync("chmod", ["-R", "u+w", join(dir, "specs"), join(dir, FETCHED)]);
    rmSync(join(dir, "specs"), { recursive: true });
    rmSync(join(dir, FETCHED), { recursive: true });
    expect(isFetched(pinned, dir)).toBe(false);
    expect(problems(pinned, dir)).toEqual([expect.stringMatching(/quotes\/v1\.0\.0 \([0-9a-f]{12}\) is not fetched/), "run task spec:fetch"]);
    fetch(pinned, dir);
    expect(isFetched(pinned, dir)).toBe(true);
    expect(problems(pinned, dir)).toEqual([]);
  });

  it("a pin that has moved is not the one fetched", () => {
    const [specs, dir] = [suite(), api()];
    pin("quotes", specs, dir);
    const moved = { repo: specs, service: "quotes", version: "1.1.0", sha: release(specs, "1.1.0") };
    expect(isFetched(moved, dir)).toBe(false);
  });

  it("specs/ edited, added to or cut is refused, and fetching puts the release back", () => {
    const [specs, dir] = [suite(), api()];
    const pinned = pin("quotes", specs, dir);
    chmodSync(join(dir, "specs/contracts"), 0o755);
    chmodSync(join(dir, "specs/contracts/openapi.v1.yaml"), 0o644);
    writeFileSync(join(dir, "specs/contracts/openapi.v1.yaml"), "openapi: 3.1.0\ninfo: { title: Quotes, version: 9.9.9 }\n");
    writeFileSync(join(dir, "specs/contracts/asyncapi.v1.yaml"), "asyncapi: 3.0.0\n");
    chmodSync(join(dir, "specs/features"), 0o755);
    rmSync(join(dir, "specs/features/quote.feature"));
    // The release is still the one fetched: nothing fetches over the edit unasked.
    expect(isFetched(pinned, dir)).toBe(true);
    expect(stale(pinned, dir)).toEqual(["specs/features/quote.feature is missing", "specs/contracts/asyncapi.v1.yaml is not in the release", "specs/contracts/openapi.v1.yaml differs from the release"]);
    expect(problems(pinned, dir).at(-1)).toMatch(/never edited here: it is written in .* - change it there, then move the pin/);
    fetch(pinned, dir);
    expect(problems(pinned, dir)).toEqual([]);
  });

  it("the fetched release edited where it is kept is refused too", () => {
    const [specs, dir] = [suite(), api()];
    const pinned = pin("quotes", specs, dir);
    const kept = join(dir, FETCHED, "specs/quotes/contracts");
    chmodSync(kept, 0o755);
    chmodSync(join(kept, "openapi.v1.yaml"), 0o644);
    writeFileSync(join(kept, "openapi.v1.yaml"), "openapi: 3.1.0\n");
    expect(stale(pinned, dir)).toEqual([expect.stringMatching(/\.contracts\/ is not the release as it was fetched \(specs\/quotes\/contracts\/openapi\.v1\.yaml\)/)]);
  });

  it("a tag moved after it was pinned is refused, and so is one that is gone", () => {
    const [specs, dir] = [suite(), api()];
    const pinned = pin("quotes", specs, dir);
    write(specs, "specs/quotes/service.yaml", "name: quotes\nversion: 1.0.0\n# cut again\n");
    git(specs, "add", "-A");
    git(specs, "commit", "-q", "-m", "quotes 1.0.0, again");
    git(specs, "tag", "-f", "quotes/v1.0.0");
    expect(problems(pinned, dir)).toEqual([expect.stringMatching(/quotes\/v1\.0\.0 now names [0-9a-f]{12}, and contracts\.lock pins [0-9a-f]{12}: the tag was moved/)]);
    git(specs, "tag", "-d", "quotes/v1.0.0");
    expect(problems(pinned, dir)).toEqual([expect.stringMatching(/no longer has the tag quotes\/v1\.0\.0/)]);
  });
});

describe("what is only the spec's owner's to run", () => {
  const script = resolve("scripts/spec-pin.ts");
  const own = (dir: string, ...args: string[]) => spawnSync("node", ["--experimental-strip-types", "--no-warnings", script, "own", ...args], { cwd: dir, encoding: "utf8" });

  it("runs where the spec is written", () => {
    const run = own(api(), "spec:compat", "--", "node", "-e", "console.log('compared'); process.exit(3)");
    expect(run.stdout).toBe("compared\n");
    expect(run.status).toBe(3);
  });

  it("is skipped, or refused, where the spec is pinned - and says where it is written", () => {
    const [specs, dir] = [suite(), api()];
    pin("quotes", specs, dir);
    const skipped = own(dir, "spec:compat", "--", "node", "-e", "process.exit(3)");
    expect(skipped.status).toBe(0);
    expect(skipped.stdout).toMatch(/^spec:compat skipped - specs\/ is quotes\/v1\.0\.0 of .*, pinned by contracts\.lock/);
    const refused = own(dir, "--refuse", "data:generate", "--", "node", "-e", "process.exit(0)");
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/^data:generate is not done here: specs\/ is quotes\/v1\.0\.0 of .* - it is written in /);
  });

  it("status says whether the pinned release is the one fetched", () => {
    const [specs, dir] = [suite(), api()];
    const status = () => spawnSync("node", ["--experimental-strip-types", "--no-warnings", script, "status"], { cwd: dir }).status;
    expect(status()).toBe(0);
    pin("quotes", specs, dir);
    expect(status()).toBe(0);
    writeFileSync(join(dir, LOCK), lockText({ repo: specs, service: "quotes", version: "1.1.0", sha: release(specs, "1.1.0") }));
    expect(status()).toBe(1);
  });
});
