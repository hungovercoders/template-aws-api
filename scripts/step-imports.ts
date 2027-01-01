// Gate (in steps:check): a scenario reaches the API only through its public
// interface. The API's own step definitions - every file in steps/ that the
// skeleton does not hold - may import packages, Node's modules and each
// other, and nothing else: not src/, not the store, not local/. What a step
// needs of the running API (the world, the events, the messages) the
// skeleton's steps provide, over HTTP and the local stack.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { lock } from "./components-lib.ts";

const SPECIFIER = /\b(?:from|import)\s*\(?\s*["']([^"']+)["']|\brequire\s*\(\s*["']([^"']+)["']/g;

/** What one step file imports that reaches past the steps: each as "specifier". */
export function reachesPast(file: string, source: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(SPECIFIER)) {
    const specifier = match[1] ?? match[2] ?? "";
    if (!specifier.startsWith(".") && !specifier.startsWith("/")) continue; // a package or node:
    if (!normalize(join(dirname(file), specifier)).startsWith("steps/")) found.push(specifier);
  }
  return found;
}

/** Every import of the API's own step files that reaches past the steps, as "file: specifier". */
export function stepImportProblems(dir = "steps", skeleton = new Set([...lock().keys()].map((entry) => entry.split("#")[0]))): string[] {
  const files = readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.[cm]?[jt]s$/.test(name))
    .map((name) => join(dir, name))
    .filter((file) => !skeleton.has(file));
  return files.flatMap((file) => reachesPast(file, readFileSync(file, "utf8")).map((specifier) => `${file}: ${specifier}`));
}
