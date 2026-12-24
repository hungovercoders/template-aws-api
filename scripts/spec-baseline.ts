// The last published spec: what a change to a contract is compared with.
// On a branch it is where the branch left the default branch; on the default
// branch, the commit before. Override with SPEC_BASELINE=<git ref>.
import { spawnSync } from "node:child_process";

const git = (...args: string[]) => {
  const result = spawnSync("git", args, { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : undefined;
};

/**
 * Whether this clone holds only the newest part of the history (git clone --depth, the
 * default of many CI checkouts and agent sessions): what is read from it ends where it does.
 */
export function shallow(cwd = "."): boolean {
  return spawnSync("git", ["rev-parse", "--is-shallow-repository"], { cwd, encoding: "utf8" }).stdout.trim() === "true";
}

/** How to get the rest of a shallow clone's history; said wherever one is refused. */
export const UNSHALLOW = "fetch the rest (git fetch --unshallow) and run this again";

export function baseline(): string | undefined {
  if (process.env.SPEC_BASELINE) return process.env.SPEC_BASELINE;
  const head = git("rev-parse", "HEAD");
  const trunk = ["origin/HEAD", "origin/main", "origin/master"].find((ref) => git("rev-parse", "--verify", "--quiet", ref));
  const fork = trunk && git("merge-base", "HEAD", trunk);
  if (fork && fork !== head) return fork;
  // A shallow clone can end before the commit where this branch left the default branch.
  // The commit before this one is then the branch's own, and comparing with it would pass
  // a change that was never compared with what is published.
  if (trunk && !fork && shallow()) {
    console.error(`this clone is shallow, and ends before where this branch left ${trunk}: there is no published spec to compare with - ${UNSHALLOW}`);
    process.exit(1);
  }
  return git("rev-parse", "--verify", "--quiet", "HEAD~1");
}

// A file as it was at a ref, or undefined when it was not there.
export const show = (ref: string, path: string) => git("show", `${ref}:${path}`);
