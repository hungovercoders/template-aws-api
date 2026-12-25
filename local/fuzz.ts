// The fuzz run: schemathesis generates requests from the contract (a fixed seed) and holds
// every response to it, signed in as each caller the API names.
//   node local/fuzz.ts          against a stack that is already up (BASE_URL); task contract:fuzz:run
// By default there is one caller, `fuzz`, whose token has no claims. An API whose operations
// are for callers with a role says who the fuzzer is in fuzz.json, a file of its own:
//   { "callers": [{ "subject": "fuzz-staff", "claims": { "role": "staff" } }] }
// The run is made once for each, from an empty table, and fails if any fails. The file says
// who calls and nothing else: the checks, the seed and how much is generated are the skeleton's.
// FUZZ_CALLER=<subject> makes the run as that one of them: CI gives each a job of its own.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { tokenFor } from "./token.ts";

export type Caller = { subject: string; claims: Record<string, string> };
export const FILE = "fuzz.json";
const DEFAULT: Caller[] = [{ subject: "fuzz", claims: {} }];
const SUBJECT = /^[A-Za-z0-9._@-]{1,64}$/;

/** The callers a fuzz.json names; throws, saying what is wrong, when it says anything else. */
export function callers(text: string | undefined): Caller[] {
  if (text === undefined) return DEFAULT;
  let said: unknown;
  try {
    said = JSON.parse(text);
  } catch (error) {
    throw new Error(`${FILE} is not JSON: ${(error as Error).message}`);
  }
  const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
  if (!isObject(said) || Object.keys(said).some((key) => key !== "callers")) throw new Error(`${FILE} says who the fuzz run signs in as and nothing else: { "callers": [...] }`);
  const list = said.callers;
  if (!Array.isArray(list) || list.length < 1 || list.length > 10) throw new Error(`${FILE}: callers is a list of 1 to 10 callers`);
  const found = list.map((one, index) => {
    const where = `${FILE}: callers[${index}]`;
    if (!isObject(one) || Object.keys(one).some((key) => key !== "subject" && key !== "claims")) throw new Error(`${where} is { "subject": "...", "claims": { ... } }`);
    if (typeof one.subject !== "string" || !SUBJECT.test(one.subject)) throw new Error(`${where}.subject is 1 to 64 letters, digits and . _ @ -`);
    const claims = one.claims ?? {};
    // API Gateway hands every claim to the Lambda as a string.
    if (!isObject(claims) || Object.values(claims).some((value) => typeof value !== "string")) throw new Error(`${where}.claims is an object of strings`);
    return { subject: one.subject, claims: claims as Record<string, string> };
  });
  const twice = found.find((one, index) => found.findIndex((other) => other.subject === one.subject) !== index);
  if (twice) throw new Error(`${FILE}: the subject ${twice.subject} is there twice`);
  return found;
}

/** The callers of one run: all of them, or the one named - which must be one of them, so a job cannot pass by fuzzing as nobody. */
export function chosen(list: Caller[], only: string | undefined): Caller[] {
  if (!only) return list;
  const one = list.find((caller) => caller.subject === only);
  if (!one) throw new Error(`FUZZ_CALLER is ${only}, and the callers are ${list.map((caller) => caller.subject).join(", ")}`);
  return [one];
}

if (process.argv[1]?.endsWith("fuzz.ts")) {
  let list: Caller[];
  try {
    list = chosen(callers(existsSync(FILE) ? readFileSync(FILE, "utf8") : undefined), process.env.FUZZ_CALLER);
  } catch (error) {
    console.error(`contract:fuzz failed - ${(error as Error).message}`);
    process.exit(1);
  }
  const { BASE_URL, AWS_CA_BUNDLE, FUZZ_PHASES } = process.env;
  if (!BASE_URL || !AWS_CA_BUNDLE) {
    console.error("contract:fuzz failed - no stack is up (BASE_URL, AWS_CA_BUNDLE): run task contract:fuzz");
    process.exit(1);
  }
  const failed: string[] = [];
  for (const caller of list) {
    const who = `${caller.subject}${Object.keys(caller.claims).length ? ` (${Object.entries(caller.claims).map(([name, value]) => `${name}=${value}`).join(", ")})` : ""}`;
    if (list.length > 1) console.log(`\ncontract:fuzz - as ${who}`);
    // Start from an empty table whatever ran before.
    const reset = spawnSync(process.execPath, ["--import", "tsx", "local/table.ts", "reset"], { stdio: "inherit" });
    if (reset.status !== 0) process.exit(reset.status ?? 1);
    const run = spawnSync(
      "uv",
      [
        ...["run", "--project", "tools/fuzz", "--locked", "schemathesis", "run", "src/generated/openapi.json"],
        ...["--url", BASE_URL, "--seed", "1", "--max-examples", "25", "--request-timeout", "10"],
        ...["--tls-verify", AWS_CA_BUNDLE, "-H", `Authorization: Bearer ${tokenFor(caller.subject, caller.claims)}`],
        ...(FUZZ_PHASES ? ["--phases", FUZZ_PHASES] : []),
        ...["--checks", "not_a_server_error,status_code_conformance,content_type_conformance,response_schema_conformance"],
      ],
      { stdio: "inherit" },
    );
    if (run.status !== 0) failed.push(who);
  }
  if (failed.length > 0) {
    if (list.length > 1) console.error(`contract:fuzz failed - as ${failed.join("; as ")}`);
    process.exit(1);
  }
}
