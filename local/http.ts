// The requests in http/*.http, sent with apic.
//   node local/http.ts                  - pick one on apic's screen; with no terminal, list them
//   node local/http.ts <name> [...]     - send requests by name, in order (create_thing_v0), with any flag of `apic run`
//   node local/http.ts --all            - send every request of every file
// Each response is held to the contract (src/generated/openapi.json): its
// status, content type and body. ENV=mock is `task mock`, ENV=local (the
// default) the stack `task dev` keeps up, ENV=aws your deployed stack, from
// http/http-client.private.env.json.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const env = process.env.ENV ?? "local";
const asked = process.argv.slice(2);
const flags = ["-C", "http", "--env", env];

const CONTRACT = "src/generated/openapi.json";
const checked = existsSync(CONTRACT);
if (checked) flags.push("--openapi", CONTRACT);

if (env === "local") {
  // The local stack's URL, a token and its certificate come from the running `task dev`.
  if (!existsSync(".local/stack.json")) fail("The local stack is not running. Start it in another terminal with: task dev");
  const stack = JSON.parse(readFileSync(".local/stack.json", "utf8")) as { base_url: string; token: string; ca?: string };
  flags.push("--var", `base_url=${stack.base_url}`, "--var", `token=${stack.token}`);
  if (stack.ca) flags.push("--cacert", stack.ca);
  // The emulator serves the API under a path of its own, which the contract does not name.
  if (checked) flags.push("--openapi-base", stack.base_url);
}

const all = asked.includes("--all");
const rest = asked.filter((argument) => argument !== "--all");
const files = () =>
  readdirSync("http")
    .filter((name) => name.endsWith(".http"))
    .sort();
const command = all ? ["run", ...files(), ...rest] : rest.length > 0 ? ["run", ...rest] : process.stdout.isTTY ? ["ui"] : ["list"];

const run = spawnSync("apic", [...command, ...flags], { stdio: "inherit" });
if (run.error) fail(`could not run apic (${run.error.message}) - it is a tool of mise.toml: mise install`);
process.exit(run.status ?? 1);
