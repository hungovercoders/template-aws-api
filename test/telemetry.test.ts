import { describe, expect, it } from "vitest";
import { TOOLS, read } from "../scripts/telemetry.ts";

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
});
