// What CI skips (scripts/ci-plan.mjs): a part of `task ci` runs again whenever a file it reads has changed.
import { expect, test } from "vitest";
import { PARTS, fingerprint, inputs } from "../scripts/ci-plan.mjs";

const file = (path: string, blob = "a") => `100644 ${blob.repeat(40)} 0\t${path}`;
const tree = ["README.md", "docs/testing.md", "docs/demo.gif", ".stage", "test/policy.test.ts", "http/contract.http", "steps/given.ts", "specs/features/quotes.feature", "specs/contracts/openapi.v0.yaml", "src/operations/bind_quote_v0.ts", "infra/main.tf", "Taskfile.yml", "package-lock.json", "local/stack.mjs"].map((path) => file(path));
const parts = Object.keys(PARTS) as (keyof typeof PARTS)[];
/** The parts that run again when one file changes, or a new one appears. */
const rerun = (path: string) => {
  const changed = tree.some((line) => line.endsWith(`\t${path}`)) ? tree.map((line) => (line.endsWith(`\t${path}`) ? file(path, "b") : line)) : [...tree, file(path)];
  return parts.filter((part) => fingerprint(part, changed) !== fingerprint(part, tree));
};

test("words about the API run nothing again", () => {
  for (const path of ["README.md", "docs/testing.md", "docs/demo.gif", ".stage", "CHANGELOG.md", ".claude/skills/write-spec/SKILL.md", "site/book.toml", "site/theme/course.css"]) expect(rerun(path), path).toEqual([]);
});

test("a unit test or a generated request runs only the gates that need no stack", () => {
  for (const path of ["test/policy.test.ts", "http/contract.http", "rules/house.yaml", ".spectral.yaml"]) expect(rerun(path), path).toEqual(["static"]);
});

test("a step or a scenario runs the scenarios again, and not the fuzz run that never reads them", () => {
  for (const path of ["steps/given.ts", "specs/features/quotes.feature", "cucumber.mjs"]) expect(rerun(path), path).toEqual(["static", "scenarios"]);
});

test("the contract, the code, the infrastructure and the skeleton run everything again", () => {
  for (const path of ["specs/contracts/openapi.v0.yaml", "src/operations/bind_quote_v0.ts", "infra/main.tf", "Taskfile.yml", "package-lock.json", "local/stack.mjs", "specs/slos/availability.yaml", "messages/policy_bound_v1.json"]) expect(rerun(path), path).toEqual(parts);
});

test("a file nothing is known about runs everything again", () => {
  expect(rerun("something/new.bin")).toEqual(parts);
  expect(rerun(".github/workflows/ci.yml")).toEqual(parts);
});

test("a file is read by its whole path: a markdown file is words wherever it is, a folder only from the root", () => {
  expect(inputs("static", [file("src/docs/handler.ts"), file("src/notes.md")])).toEqual([file("src/docs/handler.ts")]);
});
