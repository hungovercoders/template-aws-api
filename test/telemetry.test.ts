import { describe, expect, it } from "vitest";
import { TOOLS, editorProblems, read } from "../scripts/telemetry.ts";

const all = (value: string) => Object.keys(TOOLS).map((key) => `${key}=${value}`).join("\n");

describe("telemetry:check", () => {
  it("accepts on or off for every tool, with comments between", () => {
    expect(read(`# why\n${all("on")}\n`).problems).toEqual([]);
    expect(read(all("off")).choices.get("TELEMETRY_TERRAFORM")).toBe("off");
  });

  it("fails when a tool is not answered for", () => {
    const text = all("on").split("\n").slice(1).join("\n");
    expect(read(text).problems).toEqual([expect.stringContaining(`${Object.keys(TOOLS)[0]} is missing`)]);
  });

  it("fails for an answer that is not on or off, a tool it does not know and one said twice", () => {
    const problems = read(`${all("on")}\nTELEMETRY_TERRAFORM=1\nTELEMETRY_OTHER=off\nnot a line\n`).problems;
    expect(problems).toEqual([expect.stringContaining("said twice"), expect.stringContaining("TELEMETRY_OTHER is not a tool"), expect.stringContaining("not NAME=on")]);
    expect(read(all("yes")).problems).toHaveLength(Object.keys(TOOLS).length);
  });

  it("holds the editor's settings to an answer for a recommended extension that reports its use", () => {
    const recommends = '{\n  // why\n  "recommendations": [\n    "RedHat.vscode-yaml",\n    "vitest.explorer",\n  ]\n}';
    expect(editorProblems(recommends, '{\n  // yours\n  "redhat.telemetry.enabled": false\n}')).toEqual([]);
    expect(editorProblems(recommends, "{}")).toEqual([expect.stringContaining('"redhat.telemetry.enabled"')]);
    expect(editorProblems(recommends, undefined)).toHaveLength(1);
    expect(editorProblems('{ "recommendations": ["vitest.explorer"] }', undefined)).toEqual([]);
    expect(editorProblems(undefined, undefined)).toEqual([]);
  });
});
