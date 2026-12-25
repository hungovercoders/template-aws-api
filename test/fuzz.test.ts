// fuzz.json says who the fuzz run signs in as, and nothing that could make the run prove less.
import { describe, expect, it } from "vitest";
import { callers, chosen } from "../local/fuzz.ts";
import { fuzzCallers } from "../scripts/ci-plan.mjs";

describe("the fuzz run's callers", () => {
  it("is one caller with no claims when the API names none", () => {
    expect(callers(undefined)).toEqual([{ subject: "fuzz", claims: {} }]);
  });

  it("is the callers the API names, each with its claims", () => {
    expect(callers(JSON.stringify({ callers: [{ subject: "fuzz-staff", claims: { role: "staff" } }, { subject: "fuzz-visitor" }] }))).toEqual([
      { subject: "fuzz-staff", claims: { role: "staff" } },
      { subject: "fuzz-visitor", claims: {} },
    ]);
  });

  it.each([
    ["anything but who calls", { callers: [{ subject: "fuzz" }], max_examples: 1 }, /nothing else/],
    ["a setting on a caller", { callers: [{ subject: "fuzz", checks: [] }] }, /callers\[0\] is/],
    ["no callers", { callers: [] }, /1 to 10 callers/],
    ["a subject a token cannot carry", { callers: [{ subject: "two words" }] }, /subject is/],
    ["a claim that is not a string", { callers: [{ subject: "fuzz", claims: { admin: true } }] }, /object of strings/],
    ["a subject twice", { callers: [{ subject: "fuzz" }, { subject: "fuzz" }] }, /there twice/],
  ])("refuses %s", (_what, said, message) => {
    expect(() => callers(JSON.stringify(said))).toThrow(message);
  });

  it("makes the run as one of them when one is named, and refuses a name that is none of them", () => {
    const list = callers(JSON.stringify({ callers: [{ subject: "fuzz-staff" }, { subject: "fuzz-visitor" }] }));
    expect(chosen(list, undefined)).toEqual(list);
    expect(chosen(list, "fuzz-visitor")).toEqual([{ subject: "fuzz-visitor", claims: {} }]);
    expect(() => chosen(list, "fuzz")).toThrow(/the callers are fuzz-staff, fuzz-visitor/);
  });

  it("gives CI a job for each caller, and one that fails by saying why when the file cannot be read", () => {
    expect(fuzzCallers(undefined)).toEqual(["fuzz"]);
    expect(fuzzCallers(JSON.stringify({ callers: [{ subject: "fuzz-staff" }, { subject: "fuzz-visitor" }] }))).toEqual(["fuzz-staff", "fuzz-visitor"]);
    for (const broken of ["callers: fuzz", "{}", JSON.stringify({ callers: [{ subject: 1 }] }), JSON.stringify({ callers: [] })]) expect(fuzzCallers(broken)).toEqual(["fuzz"]);
  });

  it("refuses a file that is not JSON", () => {
    expect(() => callers("callers: fuzz")).toThrow(/not JSON/);
  });
});
