import { describe, expect, it } from "vitest";
import { commandProblems, dockerProblems, miseProblems, npmProblems, pythonProblems, terraformProblems, workflowProblems } from "../scripts/pins.ts";

describe("pins:check", () => {
  it("holds every npm dependency and override to an exact version", () => {
    const manifest = JSON.stringify({
      dependencies: { exact: "1.2.3", caret: "^1.2.3" },
      devDependencies: { tilde: "~1.2.3", tag: "latest", pre: "1.0.0-beta.1" },
      overrides: { range: ">=2", nested: { inner: "2.x" } },
    });
    const problems = npmProblems("package.json", manifest);
    expect(problems.map((problem) => problem.match(/ (\S+) is "/)?.[1])).toEqual(["caret", "tilde", "tag", "range", "inner"]);
  });

  it("holds every mise tool to major.minor.patch", () => {
    const text = '[tools]\nnode = "22"\ntask = "3.52.0"\n"github:a/b" = { version = "0.13.0", bin = "b" }\n"github:c/d" = "latest"\n[settings]\nlockfile = "x"\n';
    expect(miseProblems("mise.toml", text).map((problem) => problem.split(" ")[1])).toEqual(["node", "github:c/d"]);
  });

  it("holds a Python tool project to name==version", () => {
    const text = '[project]\ndependencies = [\n  "a==1.2.3",\n  "b[x,y]==2.0",\n  "c>=1",\n  "d",\n]\n';
    expect(pythonProblems("tools/x/pyproject.toml", text).map((problem) => problem.match(/"([^"]+)"/)?.[1])).toEqual(["c>=1", "d"]);
  });

  it("holds every Terraform provider to an exact version", () => {
    const text = 'terraform {\n  required_version = ">= 1.9"\n  required_providers {\n    aws = {\n      source  = "hashicorp/aws"\n      version = "6.73.0"\n    }\n    archive = {\n      source  = "hashicorp/archive"\n      version = "~> 2.7"\n    }\n    awscc = { source = "hashicorp/awscc" }\n  }\n}\n';
    expect(terraformProblems("infra/main.tf", text).map((problem) => problem.match(/provider (\S+)/)?.[1])).toEqual(["hashicorp/archive", "hashicorp/awscc"]);
    expect(terraformProblems("infra/tags.tf", 'resource "x" "y" {}\n')).toEqual([]);
  });

  it("holds a workflow to actions by commit, a named runner and mise at a version", () => {
    const commit = "3d3c42e5aac5ba805825da76410c181273ba90b1";
    const text = `jobs:\n  good:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/checkout@${commit} # v7\n      - uses: ./local-action\n      - uses: jdx/mise-action@${commit}\n        with:\n          version: 2026.12.6\n  bad:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v7\n      - uses: jdx/mise-action@${commit}\n`;
    const problems = workflowProblems(".github/workflows/ci.yml", text);
    expect(problems).toHaveLength(3);
    expect(problems.every((problem) => problem.includes("job bad"))).toBe(true);
  });

  it("holds a Dockerfile to images by digest", () => {
    const digest = `sha256:${"a".repeat(64)}`;
    const text = `FROM node:22@${digest} AS build\nFROM build AS test\nFROM scratch\nFROM --platform=linux/amd64 alpine:3.20\n`;
    expect(dockerProblems("Dockerfile", text)).toEqual(["Dockerfile: FROM alpine:3.20 - by digest (image:tag@sha256:...)"]);
  });

  it("finds a command that fetches by name when it runs", () => {
    const text = [
      "# npx --yes in a comment is not a command",
      "- npx --yes some-tool@1.0.0 run",
      "- uvx --from tool==1.0.0 tool",
      "- pip install thing",
      "- npm install",
      "- npm install --package-lock-only",
      "- npm ci --prefix tools/emulator",
      "- uv run --project tools/fuzz schemathesis",
      "- uv run --project tools/fuzz --locked schemathesis",
      'spawnSync("uv", ["run", "--project", "tools/data", "datacontract"])',
      'spawnSync("uv", ["run", "--project", "tools/data", "--locked", "datacontract"])',
      "- npx cucumber-js",
    ].join("\n");
    expect(commandProblems("Taskfile.yml", text).map((problem) => Number(problem.split(":")[1]))).toEqual([2, 3, 4, 5, 8, 10]);
  });
});
