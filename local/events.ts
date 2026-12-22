// The events the API publishes, from the command line.
//   node local/events.ts tail [type]     - follow the events on the bus as they are published, each held to the
//                                          contract; all of them, or one type; --json for evic's own lines
//   node local/events.ts outbox          - the events written but not yet on the bus
//   node local/events.ts unpublished     - the events that could not be published, and why
//   node local/events.ts retry           - publish those again, and take each off the list once it is on the bus;
//                                          also what has waited in the outbox longer than the forwarder would leave it
// ENV=local (the default) is the stack `task dev` keeps up; ENV=aws is the
// deployed stack, with your AWS credentials.
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import { DeleteMessageCommand, GetQueueAttributesCommand, ReceiveMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, DynamoDBDocumentClient, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { busEntry } from "../src/lib/outbox.ts";
import { stackOutputs } from "./outputs.ts";

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};
const { table_name: table, event_bus_name: busName, unpublished_queue_url: unpublished } = stackOutputs("events");
if (!table || !busName || !unpublished) fail("events: the stack publishes no events");
// Through the configured endpoint, not the host in the queue's URL: AWS Emulator gives its queues URLs that name AWS itself.
const sqs = new SQSClient({ useQueueUrlAsEndpoint: false });

type Event = { id?: string; type?: string; source?: string; time?: string; subject?: string; data?: unknown };
const show = (event: Event) => console.log(`${event.time ?? ""}  ${event.type ?? "(no type)"}${event.subject ? `  ${event.subject}` : ""}\n${JSON.stringify(event.data ?? event, null, 2)}\n`);

const EVIC = ".local/evic";
type Schema = { allOf?: Schema[]; properties?: Record<string, Schema & { const?: string }> };
/** Every schema an allOf brings together, itself included. */
const parts = (schema: Schema): Schema[] => [schema, ...(schema.allOf ?? []).flatMap(parts)];
/**
 * The contract as evic reads one: a message named after each event's type,
 * whose payload is the schema of the event's data. The AsyncAPI contract
 * names a message after what happened and describes the whole CloudEvent.
 * Returns the directory it is in; undefined without a contract.
 */
function evicContracts(): string | undefined {
  const RESOLVED = "src/generated/asyncapi.json";
  if (!existsSync(RESOLVED)) return undefined;
  const contract = JSON.parse(readFileSync(RESOLVED, "utf8")) as { asyncapi: string; info: unknown; operations?: Record<string, { action: string; channel?: { messages?: Record<string, { payload?: Schema }> } }> };
  const messages: Record<string, { name: string; payload: Schema }> = {};
  for (const operation of Object.values(contract.operations ?? {})) {
    if (operation.action !== "send") continue;
    for (const message of Object.values(operation.channel?.messages ?? {})) {
      const properties = parts(message.payload ?? {}).map((part) => part.properties ?? {});
      const type = properties.map((each) => each.type?.const).find(Boolean);
      const data = properties.map((each) => each.data).find(Boolean);
      if (type && data) messages[type] = { name: type, payload: data };
    }
  }
  mkdirSync(EVIC, { recursive: true });
  writeFileSync(`${EVIC}/asyncapi.json`, JSON.stringify({ asyncapi: contract.asyncapi, info: contract.info, components: { messages } }));
  return EVIC;
}

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const bus = new EventBridgeClient({});
// Long after the forwarder would have published it, were it going to.
const STUCK_MS = 5 * 60_000;

type Written = { pk: string; sk: string; event?: Event; written_at?: string };
/** Every event in the outbox, oldest first. */
async function written(): Promise<Written[]> {
  const waiting: Written[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const page = await dynamo.send(new ScanCommand({ TableName: table, FilterExpression: "begins_with(pk, :outbox)", ExpressionAttributeValues: { ":outbox": "outbox#" }, ConsistentRead: true, ExclusiveStartKey: start }));
    waiting.push(...((page.Items ?? []) as Written[]));
    start = page.LastEvaluatedKey;
  } while (start);
  return waiting.sort((a, b) => (a.written_at ?? "").localeCompare(b.written_at ?? ""));
}

/** Put an event on the bus as the forwarder would. Returns why not, if the bus refused it. */
async function put(event: Event): Promise<string | undefined> {
  const result = await bus.send(new PutEventsCommand({ Entries: [busEntry(event as { source: string; type: string }, busName)] }));
  const refused = result.Entries?.find((entry) => entry.ErrorCode);
  return refused ? [refused.ErrorCode, refused.ErrorMessage].filter(Boolean).join(" ") : undefined;
}

const [command, wanted] = process.argv.slice(2);
if (command === "tail") {
  // evic listens on the bus itself, through a rule and a queue of its own that it removes when it stops.
  const json = process.argv.includes("--json");
  const type = process.argv.slice(3).find((argument) => !argument.startsWith("--"));
  const options = [busName!];
  const contracts = evicContracts();
  if (contracts) options.push("--contracts", contracts);
  if (type) {
    mkdirSync(EVIC, { recursive: true });
    writeFileSync(`${EVIC}/pattern.json`, JSON.stringify({ "detail-type": [type] }));
    options.push("--pattern", `${EVIC}/pattern.json`);
  }
  const evic = spawn("evic", ["tail", ...options], { stdio: ["ignore", json ? "inherit" : "pipe", "inherit"] });
  evic.on("error", (error) => fail(`events: could not run evic (${error.message}) - it is a tool of mise.toml: mise install`));
  // Ctrl-C reaches evic too; wait for it to take down what it made.
  process.on("SIGINT", () => {});
  if (evic.stdout) {
    for await (const line of createInterface({ input: evic.stdout })) {
      const heard = JSON.parse(line) as Event & { valid: boolean | null; errors: { path: string; message: string }[] };
      const verdict = heard.valid === null ? "no contract for this type" : heard.valid ? "keeps the contract" : `BREAKS the contract - ${heard.errors.map((error) => `${error.path}: ${error.message}`).join("; ")}`;
      console.log(`${heard.time ?? ""}  ${heard.type ?? "(no type)"}  ${verdict}\n${JSON.stringify(heard.data, null, 2)}\n`);
    }
  }
  process.exitCode = await new Promise<number>((resolve) => evic.on("close", (code) => resolve(code ?? 1)));
} else if (command === "outbox") {
  const waiting = await written();
  console.log(`${waiting.length} events written and not yet on the bus${waiting.length > 0 ? ":" : " - the forwarder is up to date"}\n`);
  for (const item of waiting) show(item.event ?? {});
} else if (command === "unpublished" || command === "retry") {
  const { Attributes } = await sqs.send(new GetQueueAttributesCommand({ QueueUrl: unpublished!, AttributeNames: ["ApproximateNumberOfMessages"] }));
  console.log(`about ${Attributes?.ApproximateNumberOfMessages ?? "?"} events could not be published\n`);
  const seen = new Set<string>();
  // A read is a sample of the queue, and may repeat one: stop only when several in a row bring nothing new.
  for (let reads = 0, nothingNew = 0; reads < 200 && nothingNew < 3; reads++) {
    // Looking hides nothing. Retrying holds each for a minute, so a second run does not send it twice.
    const page = await sqs.send(new ReceiveMessageCommand({ QueueUrl: unpublished!, MaxNumberOfMessages: 10, VisibilityTimeout: command === "retry" ? 60 : 0, WaitTimeSeconds: 1, MessageAttributeNames: ["All"] }));
    const fresh = (page.Messages ?? []).filter((message) => !seen.has(message.MessageId ?? ""));
    nothingNew = fresh.length === 0 ? nothingNew + 1 : 0;
    for (const message of fresh) {
      seen.add(message.MessageId ?? "");
      const event = JSON.parse(message.Body ?? "{}") as Event;
      if (command === "unpublished") {
        console.log(`why: ${message.MessageAttributes?.reason?.StringValue ?? "no reason was recorded"}`);
        show(event);
        continue;
      }
      if (!event.type || !event.source) {
        console.log(`left where it is - it is not an event that can be published: ${message.Body?.slice(0, 200)}`);
        continue;
      }
      const refused = await put(event);
      if (refused) {
        console.log(`still refused, left where it is: ${event.type} ${event.id} - ${refused}`);
        continue;
      }
      await sqs.send(new DeleteMessageCommand({ QueueUrl: unpublished!, ReceiptHandle: message.ReceiptHandle }));
      console.log(`published ${event.type} ${event.id}`);
    }
  }
  if (command === "retry") {
    // What the forwarder never dealt with: written long enough ago that it is not about to.
    const stuck = (await written()).filter((item) => Date.parse(item.written_at ?? "") < Date.now() - STUCK_MS);
    if (stuck.length > 0) console.log(`\n${stuck.length} events have waited in the outbox for more than ${STUCK_MS / 60_000} minutes; publishing them`);
    for (const { pk, sk, event } of stuck) {
      if (!event?.type || !event.source) {
        console.log(`left where it is - it is not an event that can be published: ${pk}`);
        continue;
      }
      const refused = await put(event);
      if (refused) {
        console.log(`refused, left where it is: ${event.type} ${event.id} - ${refused}`);
        continue;
      }
      await dynamo.send(new DeleteCommand({ TableName: table, Key: { pk, sk } }));
      console.log(`published ${event.type} ${event.id}`);
    }
  }
} else fail("events: tail [type] | outbox | unpublished | retry");
