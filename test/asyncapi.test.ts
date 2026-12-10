// The gates and generators of the AsyncAPI contract (tools/asyncapi), run
// against a contract of the test's own in a temporary repository.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, expect, test, vi } from "vitest";
import { parse, stringify } from "yaml";
import { changes, enveloped } from "../tools/asyncapi/asyncapi.ts";

const CONTRACT = `
asyncapi: 3.1.0
info:
  title: Beer Catalogue Events
  version: 1.0.0
  description: The messages the Beer Catalogue receives and the events it publishes.
channels:
  brewery_notices:
    address: brewery-notices
    messages:
      brewery_closed_v1:
        $ref: '#/components/messages/brewery_closed_v1'
  beer_events:
    address: beer-events
    messages:
      beer_created_v1:
        $ref: '#/components/messages/beer_created_v1'
operations:
  handle_brewery_closed_v1:
    action: receive
    summary: Retire the beers of a brewery that closed.
    channel:
      $ref: '#/channels/brewery_notices'
    messages:
      - $ref: '#/channels/brewery_notices/messages/brewery_closed_v1'
  publish_beer_created_v1:
    action: send
    summary: A beer was added to the catalogue.
    channel:
      $ref: '#/channels/beer_events'
    messages:
      - $ref: '#/channels/beer_events/messages/beer_created_v1'
components:
  messages:
    brewery_closed_v1:
      name: brewery_closed_v1
      summary: A brewery stopped trading.
      contentType: application/cloudevents+json
      payload:
        $ref: '#/components/schemas/BreweryClosedEvent'
    beer_created_v1:
      name: beer_created_v1
      summary: A beer was added.
      contentType: application/cloudevents+json
      payload:
        $ref: '#/components/schemas/BeerCreatedEvent'
  schemas:
    BreweryClosedEvent:
      allOf:
        - $ref: '../../tools/asyncapi/cloudevent.yaml#/CloudEvent'
        - type: object
          required: [data]
          properties:
            type: { type: string, const: com.example.registry.brewery.closed.v1 }
            data:
              type: object
              required: [brewery_id]
              additionalProperties: false
              properties:
                brewery_id: { type: string }
    BeerCreatedEvent:
      allOf:
        - $ref: '../../tools/asyncapi/cloudevent.yaml#/CloudEvent'
        - type: object
          required: [data]
          properties:
            type: { type: string, const: com.example.catalogue.beer.created.v1 }
            data:
              type: object
              required: [beer_id, name, abv]
              additionalProperties: false
              properties:
                beer_id: { type: string }
                name: { type: string, minLength: 1 }
                abv: { type: number, minimum: 0 }
                style: { type: string }
`;
const FEATURE = ["@operation:handle_brewery_closed_v1", "Feature: Events", "  Scenario: a brewery closes", "    Given a brewery", "  @operation:publish_beer_created_v1", "  Scenario: a beer is created", "    Given a beer", ""].join("\n");

type Document = Record<string, any>;
const base = parse(CONTRACT) as Document;
const edited = (edit: (document: Document) => void) => {
  const document = structuredClone(base);
  edit(document);
  return document;
};
const data = (document: Document) => document.components.schemas.BeerCreatedEvent.allOf[1].properties.data;

// --- What counts as breaking -------------------------------------------------
const verdict = (after: Document) => {
  const found = changes(base, after).filter((change) => change.path !== "/info/version");
  return found.some((change) => change.level === "breaking") ? "breaking" : found.some((change) => change.level === "unclassified") ? "unclassified" : found.length > 0 ? "non-breaking" : "none";
};
test.each<[string, string, (document: Document) => void]>([
  ["an optional property added", "non-breaking", (d) => (data(d).properties.brewery_id = { type: "string" })],
  ["a new event added", "non-breaking", (d) => {
    d.components.messages.beer_retired = { name: "beer_retired", payload: { type: "object" } };
    d.channels.beer_events.messages.beer_retired = { $ref: "#/components/messages/beer_retired" };
  }],
  ["a summary reworded", "non-breaking", (d) => (d.components.messages.beer_created_v1.summary = "A beer joined the catalogue.")],
  ["a description added to a property", "non-breaking", (d) => (data(d).properties.abv.description = "Alcohol by volume")],
  ["only the version changed", "none", (d) => (d.info.version = "1.1.0")],
  ["a property removed", "breaking", (d) => {
    delete data(d).properties.abv;
    data(d).required = ["beer_id", "name"];
  }],
  ["a property made required", "breaking", (d) => data(d).required.push("style")],
  ["a property's type changed", "breaking", (d) => (data(d).properties.abv.type = "string")],
  ["an event's type renamed", "breaking", (d) => (d.components.schemas.BeerCreatedEvent.allOf[1].properties.type.const = "com.example.catalogue.beer.created.v2")],
  ["an operation removed", "breaking", (d) => delete d.operations.publish_beer_created_v1],
  ["a channel's address changed", "breaking", (d) => (d.channels.beer_events.address = "beers")],
  ["a property called description removed", "breaking", (d) => {
    data(d).properties.description = { type: "string" };
    const before = structuredClone(d);
    delete data(d).properties.description;
    expect(changes(before, d).some((change) => change.level === "breaking")).toBe(true);
    delete data(d).properties.abv;
  }],
  ["required added to a payload that had none", "breaking", (d) => {
    delete data(d).required;
    const before = structuredClone(d);
    data(d).required = ["beer_id"];
    expect(changes(before, d).some((change) => change.level === "breaking")).toBe(true);
    delete data(d).properties.abv;
  }],
  ["a constraint added to a property", "breaking", (d) => (data(d).properties.name.maxLength = 10)],
  ["a payload closed to other properties", "breaking", (d) => (d.components.schemas.BeerCreatedEvent.allOf[1].additionalProperties = false)],
  ["an operation called summary removed", "breaking", (d) => {
    d.operations.summary = structuredClone(d.operations.publish_beer_created_v1);
    const before = structuredClone(d);
    delete d.operations.summary;
    expect(changes(before, d).some((change) => change.level === "breaking")).toBe(true);
    delete d.operations.publish_beer_created_v1;
  }],
])("%s is %s", (_, expected, edit) => {
  expect(verdict(edited(edit))).toBe(expected);
});

// --- The gates, as they are run ----------------------------------------------
// Each run starts node and loads AsyncAPI's parser; a test makes several, so the tests run at once -
// and on a machine with few cores each then takes as long as all of them used to.
vi.setConfig({ testTimeout: 300_000 });
const script = resolve("tools/asyncapi/asyncapi.ts");
const ENVELOPE = resolve("tools/asyncapi/cloudevent.yaml");
const tsx = import.meta.resolve("tsx");
const root = mkdtempSync(join(tmpdir(), "asyncapi-test-"));
// Never the repository these tests live in, whatever a hook has exported.
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_") && name !== "SPEC_BASELINE")), NODE_OPTIONS: "" };
// The last published contract is the commit the fixture was made with.
// Not waited for with the thread: the tests run at once, each in a repository of its own.
const run = (cwd: string, ...args: string[]) =>
  new Promise<{ status: number | null; output: string }>((done) => {
    const child = spawn(process.execPath, ["--import", tsx, script, ...args], { cwd, env: { ...env, SPEC_BASELINE: "HEAD" } });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (output += chunk));
    child.on("close", (status) => done({ status, output }));
  });
const git = (cwd: string, ...args: string[]) => {
  const result = spawnSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", env });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${result.stderr}`);
};
const write = (cwd: string, path: string, text: string) => {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), text);
};
const repository = (name: string, contract: string | null = CONTRACT) => {
  const dir = join(root, name);
  // The envelope every message extends is the skeleton's, beside its tools.
  mkdirSync(join(dir, "tools/asyncapi"), { recursive: true });
  cpSync(ENVELOPE, join(dir, "tools/asyncapi/cloudevent.yaml"));
  if (contract) write(dir, "specs/contracts/asyncapi.v1.yaml", contract);
  write(dir, "specs/features/events.feature", FEATURE);
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "published");
  return dir;
};
afterAll(() => rmSync(root, { recursive: true, force: true }));

test.concurrent("an API with no AsyncAPI contract has nothing to check", async () => {
  const dir = repository("none", null);
  for (const command of ["check", "compat", "generate", "examples"]) {
    const result = await run(dir, command);
    expect(result.output).toContain("no specs/contracts/asyncapi.v<N>.yaml");
    expect(result.status).toBe(0);
  }
});

test.concurrent("check passes a valid contract whose every operation has a scenario", async () => {
  expect((await run(repository("valid"), "check")).output).toContain("asyncapi:check ok - 2 operations (1 received, 1 published)");
});

test.concurrent("check names an operation no scenario is tagged for", async () => {
  const dir = repository("uncovered");
  write(dir, "specs/features/events.feature", FEATURE.replace("  @operation:publish_beer_created_v1\n", ""));
  const result = await run(dir, "check");
  expect(result.status).toBe(1);
  expect(result.output).toContain("operation publish_beer_created_v1 has no scenario tagged @operation:publish_beer_created_v1");
});

test.concurrent("check says what is wrong with an invalid contract", async () => {
  const result = await run(repository("invalid", CONTRACT.replace("action: receive", "action: listen")), "check");
  expect(result.status).toBe(1);
  expect(result.output).toContain("not a valid AsyncAPI document");
  expect(result.output).toContain("action");
});

test.concurrent("compat holds info.version to what changed", async () => {
  const dir = repository("compat");
  const publish = (document: Document) => write(dir, "specs/contracts/asyncapi.v1.yaml", stringify(document));
  const compat = async () => await run(dir, "compat");
  expect((await compat()).output).toContain("unchanged since");

  // A breaking change to a published major is refused, whatever the version says:
  // the changed event is a new version beside the old one, or a new major file.
  const breaking = edited((d) => {
    delete data(d).properties.abv;
    data(d).required = ["beer_id", "name"];
  });
  publish({ ...breaking, info: { ...breaking.info, version: "1.1.0" } });
  expect((await compat()).status).toBe(1);
  expect((await compat()).output).toContain("Publish a changed event as a new version beside the old one");
  expect((await compat()).output).toContain("remove /components/schemas/BeerCreatedEvent/allOf/1/properties/data/properties/abv");
  publish({ ...breaking, info: { ...breaking.info, version: "2.0.0" } });
  expect((await compat()).status).toBe(1);

  // The same change as a new major beside the published one breaks nobody.
  write(dir, "specs/contracts/asyncapi.v1.yaml", CONTRACT);
  write(dir, "specs/contracts/asyncapi.v2.yaml", stringify({ ...breaking, info: { ...breaking.info, version: "2.0.0" } }));
  expect((await compat()).status).toBe(0);
  expect((await compat()).output).toContain("v2 (specs/contracts/asyncapi.v2.yaml): new since");
  rmSync(join(dir, "specs/contracts/asyncapi.v2.yaml"));

  // Any other change needs a new minor version; an edit that changes nothing, any new version.
  const added = edited((d) => (data(d).properties.brewery_id = { type: "string" }));
  publish(added);
  expect((await compat()).output).toContain("needs at least a new minor version");
  publish({ ...added, info: { ...added.info, version: "1.1.0" } });
  expect((await compat()).status).toBe(0);
  write(dir, "specs/contracts/asyncapi.v1.yaml", `${CONTRACT}# a comment\n`);
  expect((await compat()).output).toContain("every published edit needs a new version");
});

test.concurrent("a published major is retired only once it was published deprecated", async () => {
  const dir = repository("retire");
  write(dir, "specs/contracts/asyncapi.v2.yaml", CONTRACT.replace("version: 1.0.0", "version: 2.0.0"));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "v2 beside v1");
  rmSync(join(dir, "specs/contracts/asyncapi.v1.yaml"));
  const sudden = await run(dir, "compat");
  expect(sudden.status).toBe(1);
  expect(sudden.output).toContain("specs/contracts/asyncapi.v1.yaml was removed, but the published one was not deprecated");

  write(dir, "specs/contracts/asyncapi.v1.yaml", CONTRACT.replace("version: 1.0.0", "version: 1.0.1\n  x-deprecated: true"));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "v1 deprecated");
  rmSync(join(dir, "specs/contracts/asyncapi.v1.yaml"));
  const announced = await run(dir, "compat");
  expect(announced.status).toBe(0);
  expect(announced.output).toContain("v1 (specs/contracts/asyncapi.v1.yaml): retired");
});

test.concurrent("check holds a file to its major and an event's names to its type's version", async () => {
  const dir = repository("names");
  write(dir, "specs/contracts/asyncapi.v1.yaml", CONTRACT.replace("version: 1.0.0", "version: 2.0.0"));
  expect((await run(dir, "check")).output).toContain("a file holds one major");
  write(dir, "specs/contracts/asyncapi.v1.yaml", CONTRACT.replaceAll("publish_beer_created_v1", "publish_beer_created"));
  write(dir, "specs/features/events.feature", FEATURE.replaceAll("publish_beer_created_v1", "publish_beer_created"));
  expect((await run(dir, "check")).output).toContain("operation publish_beer_created carries v1 messages, so its name ends _v1");
  write(dir, "specs/contracts/asyncapi.v1.yaml", CONTRACT.replaceAll("beer_created_v1", "beer_created").replaceAll("publish_beer_created", "publish_beer_created_v1"));
  write(dir, "specs/features/events.feature", FEATURE);
  expect((await run(dir, "check")).output).toContain("message beer_created has type com.example.catalogue.beer.created.v1, so its name ends _v1");
  rmSync(join(dir, "specs/contracts/asyncapi.v1.yaml"));
  write(dir, "specs/contracts/asyncapi.yaml", CONTRACT);
  expect((await run(dir, "check")).output).toContain("specs/contracts/asyncapi.yaml is not read");
});

test.concurrent("every message is a CloudEvent with a type of its own, named the house way", async () => {
  const problems = async (name: string, edit: (document: Document) => void) => (await run(repository(name, stringify(edited(edit))), "check")).output;
  const beer = (d: Document) => d.components.schemas.BeerCreatedEvent;
  expect((await problems("bare", (d) => (beer(d).allOf = [beer(d).allOf[1]])))).toContain("message beer_created_v1 is not a CloudEvent: its payload must extend the envelope");
  expect((await problems("untyped", (d) => delete beer(d).allOf[1].properties.type))).toContain("message beer_created_v1 does not fix its type");
  expect((await problems("shared", (d) => (beer(d).allOf[1].properties.type.const = "com.example.registry.brewery.closed.v1")))).toContain("have the same type");
  expect((await problems("dataless", (d) => (beer(d).allOf[1].required = [])))).toContain("does not require and describe its data");
});

test.concurrent("the house rules lint the contract's names and its event types", async () => {
  const lint = (name: string, edit: (document: Document) => void) => {
    const dir = repository(name, stringify(edited(edit)));
    const result = spawnSync(resolve("node_modules/.bin/spectral"), ["lint", "specs/contracts/asyncapi.v1.yaml", "--ruleset", resolve("rules/asyncapi.yaml"), "--fail-severity", "warn"], { cwd: dir, encoding: "utf8", env });
    return { status: result.status, output: result.stdout + result.stderr };
  };
  expect(lint("clean", () => {}).status).toBe(0);
  const type = (value: string) => (d: Document) => (d.components.schemas.BeerCreatedEvent.allOf[1].properties.type.const = value);
  for (const [name, value] of Object.entries({ camel: "com.example.catalogue.BeerCreated.v1", unversioned: "com.example.catalogue.beer.created", short: "beer.created.v1" })) {
    const named = lint(name, type(value));
    expect(named.status).not.toBe(0);
    expect(named.output).toContain("house-event-type-naming");
  }
  // A property of the data that happens to be called type is not the event's type.
  expect(lint("inner", (d) => (data(d).properties.type = { type: "string", const: "lager" })).status).toBe(0);
  expect(lint("badmedia", (d) => (d.components.messages.beer_created_v1.contentType = "application/json")).output).toContain("house-message-is-a-cloudevent");
  expect(lint("camel", (d) => (data(d).properties.beerId = { type: "string" })).output).toContain("house-property-names-snake-case");
});

test.concurrent("message names are one of a kind and never a path", async () => {
  const twice = edited((d) => (d.components.messages.beer_created_v1.name = "brewery_closed_v1"));
  const dir = repository("twice", stringify(twice));
  const check = await run(dir, "check");
  expect(check.status).toBe(1);
  expect(check.output).toContain('message name "brewery_closed_v1" is used by more than one message');
  expect((await run(dir, "examples")).status).toBe(1);

  const path = repository("path", stringify(edited((d) => (d.components.messages.beer_created_v1.name = "../../outside"))));
  expect((await run(path, "check")).output).toContain('message name "../../outside" is not lower snake_case');
  expect((await run(path, "examples")).status).toBe(1);
  expect(existsSync(join(root, "outside.json"))).toBe(false);
});

test.concurrent("a schema that refers to itself is reported, not crashed on", async () => {
  const recursive = edited((d) => {
    d.components.schemas.Node = { type: "object", properties: { children: { type: "array", items: { $ref: "#/components/schemas/Node" } } } };
    data(d).properties.tree = { $ref: "#/components/schemas/Node" };
  });
  const dir = repository("recursive", stringify(recursive));
  expect((await run(dir, "check")).output).toContain("asyncapi:check ok");
  expect((await run(dir, "examples")).status).toBe(0);
  const generated = await run(dir, "generate");
  expect(generated.output).not.toContain("Maximum call stack");
});

test.concurrent("two enums of the same name in different payloads keep their own values", async () => {
  const enums = edited((d) => {
    data(d).properties.status = { type: "string", enum: ["draft", "live"] };
    d.components.schemas.BreweryClosedEvent.allOf[1].properties.data.properties.status = { type: "string", enum: ["closed", "sold"] };
  });
  const dir = repository("enums", stringify(enums));
  expect((await run(dir, "generate")).status).toBe(0);
  const types = readFileSync(join(dir, "src/generated/messages.d.ts"), "utf8");
  expect(types).toMatch(/"draft" \| "live"/);
  expect(types).toMatch(/"closed" \| "sold"/);
  expect(types).not.toMatch(/export enum/);
});

test.concurrent("removing a published contract is breaking, and examples are not left behind", async () => {
  const dir = repository("removed");
  await run(dir, "examples");
  rmSync(join(dir, "specs/contracts/asyncapi.v1.yaml"));
  const compat = await run(dir, "compat");
  expect(compat.status).toBe(1);
  expect(compat.output).toContain("specs/contracts/asyncapi.v1.yaml was removed, but the published one was not deprecated");
  expect((await run(dir, "examples", "check")).output).toContain("still has examples");
  expect((await run(dir, "check")).status).toBe(0);
});

test.concurrent("an example on a base schema is not taken for the whole message", async () => {
  const dir = repository("based");
  const envelope = parse(readFileSync(ENVELOPE, "utf8")) as Document;
  envelope.CloudEvent.example = { id: "only-the-base" };
  write(dir, "tools/asyncapi/cloudevent.yaml", stringify(envelope));
  await run(dir, "examples");
  expect(JSON.parse(readFileSync(join(dir, "messages/beer_created_v1.json"), "utf8")).data).toEqual({ beer_id: "beer id", name: "name", abv: 0 });
});

test.concurrent("a change to the envelope every message extends is a breaking change to the contract", async () => {
  const dir = repository("envelope");
  const envelope = parse(readFileSync(ENVELOPE, "utf8")) as Document;
  expect((await run(dir, "compat")).output).toContain("unchanged since");
  // Words about it are not a change to it.
  envelope.CloudEvent.properties.id.description = "Reworded.";
  write(dir, "tools/asyncapi/cloudevent.yaml", stringify(envelope));
  expect((await run(dir, "compat")).output).toContain("unchanged since");
  envelope.CloudEvent.required.push("subject");
  write(dir, "tools/asyncapi/cloudevent.yaml", stringify(envelope));
  const compat = await run(dir, "compat");
  expect(compat.status).toBe(1);
  expect(compat.output).toContain("tools/asyncapi/cloudevent.yaml - the envelope every message extends");
});

test.concurrent("generate writes the resolved contract, a type for every payload and the table of operations", async () => {
  const dir = repository("generated");
  expect((await run(dir, "generate")).status).toBe(0);
  const types = readFileSync(join(dir, "src/generated/messages.d.ts"), "utf8");
  expect(types).toContain("export interface BeerCreatedEvent {");
  expect(types).toContain("'type': 'com.example.catalogue.beer.created.v1';");
  expect(types).toContain("'data': BeerCreatedEventData;");
  expect(types).toContain("export interface BeerCreatedEventData {");
  expect(types).toContain("'style'?: string;");
  // Nothing is left for a reader to guess: no anonymous names, no `any`.
  expect(types).not.toMatch(/Anonymous|\bany\b/);
  const operations = readFileSync(join(dir, "src/generated/async-operations.ts"), "utf8");
  expect(operations).toContain('"id": "handle_brewery_closed_v1"');
  expect(operations).toContain('"action": "receive"');
  expect(operations).toContain('"address": "beer-events"');
  expect(operations).toContain('"type": "com.example.catalogue.beer.created.v1"');
  expect(JSON.stringify(JSON.parse(readFileSync(join(dir, "src/generated/asyncapi.json"), "utf8")))).not.toContain("x-parser-");
});

test.concurrent("examples are written from the contract and checked against it", async () => {
  const dir = repository("examples");
  expect((await run(dir, "examples", "check")).status).toBe(1);
  expect((await run(dir, "examples")).status).toBe(0);
  expect(JSON.parse(readFileSync(join(dir, "messages/beer_created_v1.json"), "utf8"))).toEqual({
    specversion: "1.0",
    id: "id",
    source: "source",
    type: "com.example.catalogue.beer.created.v1",
    time: "2026-01-01T00:00:00Z",
    data: { beer_id: "beer id", name: "name", abv: 0 },
  });
  expect((await run(dir, "examples", "check")).output).toContain("asyncapi:examples:check ok");
  // One that no longer matches, and one for a message that is gone.
  writeFileSync(join(dir, "messages/beer_created_v1.json"), "{}\n");
  write(dir, "messages/old.json", "{}\n");
  const stale = await run(dir, "examples", "check");
  expect(stale.output).toContain("messages/beer_created_v1.json does not match the contract");
  expect(stale.output).toContain("messages/old.json is not a message in the contract");
  await run(dir, "examples");
  expect(existsSync(join(dir, "messages/old.json"))).toBe(false);
});

test.concurrent("moving a contract changes how it spells the envelope's path, which is not a change to a message", async () => {
  const at = (ref: string) => ({ components: { schemas: { Thing: { allOf: [{ $ref: ref }, { type: "object" }] } } } });
  expect(enveloped(at("../tools/asyncapi/cloudevent.yaml#/CloudEvent"))).toEqual(enveloped(at("../../tools/asyncapi/cloudevent.yaml#/CloudEvent")));
  expect(enveloped(at("#/components/schemas/Other"))).toEqual(at("#/components/schemas/Other"));
});
