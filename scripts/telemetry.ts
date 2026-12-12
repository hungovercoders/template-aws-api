// Gate: telemetry.env says on or off for every tool this repository runs that
// can report its use, and for nothing else - so what is sent is a choice
// someone wrote down, never a default nobody looked at.
//
//   node scripts/telemetry.ts    check telemetry.env, and say what was chosen
//
// The Taskfile turns each choice into the variable the tool reads. A tool that
// comes to report its use is added here, to the Taskfile's env and to telemetry.env.
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Every tool here that can report its use: the key in telemetry.env, and what a person calls it. */
export const TOOLS: Record<string, string> = {
  TELEMETRY_AWS_EMULATOR: "AWS Emulator",
  TELEMETRY_TERRAFORM: "Terraform (Checkpoint)",
  TELEMETRY_SCARF: "Scarf (with Spectral)",
};

/** What is wrong with a telemetry.env, and the choices it makes. */
export function read(text: string): { choices: Map<string, string>; problems: string[] } {
  const choices = new Map<string, string>();
  const problems: string[] = [];
  text.split("\n").forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const entry = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!entry) return void problems.push(`line ${index + 1}: "${line}" is not NAME=on or NAME=off`);
    const key = entry[1]!;
    const value = entry[2]!;
    if (!(key in TOOLS)) return void problems.push(`${key} is not a tool this repository knows to report its use - the tools are ${Object.keys(TOOLS).join(", ")}`);
    if (choices.has(key)) return void problems.push(`${key} is said twice`);
    if (value !== "on" && value !== "off") problems.push(`${key}=${value} - on or off`);
    choices.set(key, value);
  });
  for (const [key, tool] of Object.entries(TOOLS)) if (!choices.has(key)) problems.push(`${key} is missing - say on or off for ${tool}`);
  return { choices, problems };
}

function main(): void {
  const { choices, problems } = existsSync("telemetry.env") ? read(readFileSync("telemetry.env", "utf8")) : { choices: new Map<string, string>(), problems: ["there is no telemetry.env"] };
  if (problems.length > 0) {
    console.error(`telemetry:check failed - telemetry.env does not say what every tool may report:\n${problems.map((problem) => `  ${problem}`).join("\n")}`);
    process.exit(1);
  }
  console.log(`telemetry:check ok - telemetry.env says: ${Object.entries(TOOLS).map(([key, tool]) => `${tool} ${choices.get(key)}`).join(", ")}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
