// A step reaches the API only through its public interface (scripts/step-imports.ts, in steps:check).
import { expect, test } from "vitest";
import { reachesPast } from "../scripts/step-imports.ts";

test("a step may import packages, Node and other steps", () => {
  const source = `import { Then } from "@cucumber/cucumber";\nimport assert from "node:assert/strict";\nimport type { ApiWorld } from "./world.ts";\nimport { idOf } from "./things/ids.ts";`;
  expect(reachesPast("steps/things.ts", source)).toEqual([]);
});

test("a step may not import the implementation, the store or the local stack", () => {
  const source = `import { createThing } from "../src/operations/create_thing_v0.ts";\nimport { query } from "../local/db.ts";\nconst store = await import("../src/store/things.ts");`;
  expect(reachesPast("steps/things.ts", source)).toEqual(["../src/operations/create_thing_v0.ts", "../local/db.ts", "../src/store/things.ts"]);
});
