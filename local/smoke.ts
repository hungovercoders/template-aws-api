// A smoke test of a running stack: the one `task dev` keeps up (ENV=local,
// the default) or the deployed one (ENV=aws), which the deploy job runs it
// against. Two parts, and it fails if either does:
//   1. every GET in http/contract.http is sent and its response held to the
//      contract - nothing is written, so it is safe wherever it runs;
//   2. smoke/smoke.http, if the API has one, is run in order - its own
//      requests, which may write and must tidy up after themselves. While it
//      runs evic listens on the stack's bus: the flow can ask it what was
//      published ({{evic_url}}), and no event it hears may break the contract.
// It needs nothing installed but the tools of mise.toml, so the deploy job
// runs no dependency while it holds AWS credentials.
//   ENV=aws: BASE_URL and EVENT_BUS say where (else what the last deploy from here wrote, else the stack's outputs);
//   SMOKE_TOKEN is the token of the caller the flow is sent as.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { stackOutputs } from "./outputs.ts";

const fail = (message: string): never => {
  console.error(`smoke: ${message}`);
  process.exit(1);
};

const env = process.env.ENV ?? "local";
const local = env === "local";
/** What the last `task deploy` from here said of the stack it made; the deploy job has no other way to ask. */
const DEPLOYED = ".local/deployed.json";
const deployed = (): Record<string, string | undefined> => Object.fromEntries(Object.entries(JSON.parse(readFileSync(DEPLOYED, "utf8")) as Record<string, { value: unknown }>).map(([name, output]) => [name, String(output.value)]));
const outputs = local ? stackOutputs("smoke") : process.env.BASE_URL ? {} : existsSync(DEPLOYED) ? deployed() : stackOutputs("smoke");
const stack = local ? (JSON.parse(readFileSync(".local/stack.json", "utf8")) as { base_url: string; token: string; ca?: string }) : undefined;
const base = (stack?.base_url ?? process.env.BASE_URL ?? outputs.base_url ?? fail("the stack has no base_url")).replace(/\/$/, "");
const token = stack?.token ?? process.env.SMOKE_TOKEN ?? "";
const bus = process.env.EVENT_BUS ?? outputs.event_bus_name;

// apic is sent nowhere but the API and evic, and is given no AWS credentials.
const plain = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^AWS_(ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN)$/.test(name)));
const sent = ["--var", `base_url=${base}`, "--var", `token=${token}`, ...(stack?.ca ? ["--cacert", stack.ca] : [])];
function apic(options: string[]): boolean {
  const run = spawnSync("apic", [...options, ...sent], { stdio: "inherit", env: plain });
  if (run.error) fail(`could not run apic (${run.error.message}) - it is a tool of mise.toml: mise install`);
  return run.status === 0;
}

/** The contract each request is held to: the resolved one when it has been generated, else each major's as it is written. */
function contracts(): { major?: string; file: string }[] {
  if (existsSync("src/generated/openapi.json")) return [{ file: "src/generated/openapi.json" }];
  return readdirSync("specs/contracts")
    .map((name) => ({ major: /^openapi\.(v\d+)\.yaml$/.exec(name)?.[1], file: `specs/contracts/${name}` }))
    .filter((contract) => contract.major);
}

/** Part 1: every GET of http/contract.http, held to the contract. */
function reads(): boolean {
  const listed = spawnSync("apic", ["list", "--json", "-C", "http"], { encoding: "utf8", env: plain });
  if (listed.error || listed.status !== 0) fail(`could not list the requests in http/\n${listed.stderr ?? listed.error?.message}`);
  const gets = (JSON.parse(listed.stdout) as { requests: { id: string; method: string; url: string; file: string }[] }).requests.filter((request) => request.method === "GET" && request.file === "contract.http");
  if (gets.length === 0) {
    console.log("smoke: the contract has no GET to send");
    return true;
  }
  let ok = true;
  for (const { major, file } of contracts()) {
    const mine = gets.filter((request) => !major || new RegExp(`/${major}(/|$|\\?)`).test(request.url)).map((request) => request.id);
    if (mine.length === 0) continue;
    console.log(`smoke: ${mine.length} GET${mine.length > 1 ? "s" : ""} held to ${file}`);
    ok = apic(["run", ...mine, "-C", "http", "--no-session", "--openapi", file, "--openapi-base", base]) && ok;
  }
  return ok;
}

/** Start evic on the bus and wait until it is listening. Returns it and where it answers. */
async function listen(): Promise<{ evic: ChildProcess; url: string }> {
  const options = ["serve", "--bus", bus!, "--addr", "127.0.0.1:0", "--json", "--quiet"];
  if (readdirSync("specs/contracts").some((name) => name.startsWith("asyncapi."))) options.push("--contracts", "specs/contracts");
  const evic = spawn("evic", options, { stdio: ["ignore", "ignore", "pipe"] });
  evic.on("error", (error) => fail(`could not run evic (${error.message}) - it is a tool of mise.toml: mise install`));
  // Its first line says where it listens; whatever else it says is for the reader.
  const lines = createInterface({ input: evic.stderr! });
  const url = await new Promise<string>((resolve) => {
    lines.on("line", (line) => {
      const listening = line.startsWith("{") ? (JSON.parse(line) as { listening?: string }).listening : undefined;
      if (listening) resolve(listening.startsWith("http") ? listening : `http://${listening}`);
      else console.error(line);
    });
    evic.on("close", (code) => fail(`evic stopped before it was listening (exit ${code}) - on AWS it needs to make a rule and a queue named evic-* (docs/deploying.md)`));
  });
  // On a bus it answers 503 until its rule is live.
  for (let tries = 0; ; tries++) {
    const health = await fetch(`${url}/v1/health`).catch(() => undefined);
    if (health?.ok) break;
    if (tries > 240) fail("evic was not listening on the bus after a minute");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  evic.removeAllListeners("close");
  return { evic, url };
}

/** Part 2: the API's own flow, with evic listening when the stack publishes. */
async function flow(): Promise<boolean> {
  if (!existsSync("smoke/smoke.http")) {
    console.log("smoke: no smoke/smoke.http - only the reads were sent");
    return true;
  }
  const heard = bus ? await listen() : undefined;
  console.log(`smoke: smoke/smoke.http${heard ? `, with evic listening on ${bus}` : ""}`);
  let ok = apic(["run", "smoke.http", "-C", "smoke", "--no-session", ...(heard ? ["--var", `evic_url=${heard.url}`] : [])]);
  if (heard) {
    const { events } = (await (await fetch(`${heard.url}/v1/events`)).json()) as { events: { type: string; valid: boolean | null; errors: { path: string; message: string }[] }[] };
    const broken = events.filter((event) => event.valid === false);
    for (const event of broken) console.error(`smoke: ${event.type} breaks the contract - ${event.errors.map((error) => `${error.path}: ${error.message}`).join("; ")}`);
    console.log(`smoke: evic heard ${events.length} event${events.length === 1 ? "" : "s"}, ${broken.length} of them breaking the contract`);
    ok = ok && broken.length === 0;
    // It takes down the rule and the queue it made before it goes.
    heard.evic.kill("SIGINT");
    await new Promise((resolve) => heard.evic.on("close", resolve));
  }
  return ok;
}

const read = reads();
const flowed = await flow();
if (!read || !flowed) fail(`failed against ${base}`);
console.log(`smoke ok - ${base}`);
