# How the API this template produces is designed, and why

> **For** whoever wants to understand why an API built on this template is shaped as it is. **When** before building on it, or when a design choice in the skeleton needs explaining.

Nineteen lessons, in the order the ideas depend on each other. Each one names a concept, shows the technique in the real code, and gives the reason the design went that way.

The running example is the Beer Catalogue API in [`examples/beer-catalogue/`](beer-catalogue): six HTTP operations, one message it receives, four events it publishes, and 67 scenarios that prove it. Code excerpts are from this repository, shortened.

### Before lesson 1: make the example

The example is stored as what each step adds to the template. This command lays it over the template as a repository of its own, so every path in the lessons exists there.

```sh
mise trust && mise install
task example -- beer-catalogue implementation
cd .local/examples/beer-catalogue-implementation && mise trust
task dev          # terminal 1: the API on AWS Emulator, with a URL and a token
task http         # terminal 2: pick a request and send it
```

This is what it looks like running: a beer is added, a bad request is refused with the reasons, the published event is shown, then compacted to Parquet in S3 and queried with SQL.

![Terminal recording of the Beer Catalogue API on AWS Emulator: task dev applies the stack, a curl adds a beer and gets a 201, an invalid request is refused, the published event is shown, then the events are compacted to Parquet and queried](../.github/images/api-in-action.gif)

### The map: what the finished stack looks like

Keep this picture in mind. Parts one to three cover the top row, the HTTP path into the table. Part four covers the rest: messages in, events out, and events kept in S3.

```mermaid
flowchart TB
  caller(["API callers"]) <-->|"HTTP (OpenAPI)"| gateway["API Gateway"]
  gateway --> api["Lambda: your operations"]
  api --> table[("DynamoDB: your data and the outbox")]
  sender(["Other services"]) -->|"messages (AsyncAPI)"| queue[["SQS queue"]]
  queue --> consumer["Lambda: your consumers"]
  queue -.->|"after retries"| dlq[["Dead-letter queue"]]
  consumer --> table
  table -->|"stream"| forwarder["Lambda: forwarder"]
  forwarder -->|"events (AsyncAPI, CloudEvents)"| bus{{"EventBridge bus"}}
  bus --> subscriber(["Subscribers"])
  bus --> firehose["Firehose"] --> raw[("S3: raw JSON")]
  raw --> compactor["Lambda: compactor, daily"] --> parquet[("S3: Parquet")]
```

## Part one: the premise

### 1. Solve known problems once

*The repository is split into a skeleton that is the same for every API and a small area that is yours.*

**Concept.**

Every Lambda API needs a router, request validation, a test harness, a pipeline and Terraform. None of that differs between a beer catalogue and an order service. What differs is the business logic. The template draws a hard line between the two.

| The skeleton (fixed)                                                             | The API (written from the spec)                                                      |
|----------------------------------------------------------------------------------|--------------------------------------------------------------------------------------|
| `src/lib/`, `src/handler.ts`, `infra/`, `local/`, `scripts/`, `Taskfile.yml`, CI | `specs/`, `src/operations/`, `src/domain/`, `src/store/`, `src/consumers/`, `steps/` |

**Technique.**

`skeleton.lock` holds a SHA-256 of every skeleton file. `task skeleton:check` is the first gate in `task ci` and fails if any file differs. Changing the skeleton is possible, but only on purpose: `task skeleton:lock` rewrites the lock, and the changed lock shows up in the diff for a reviewer to question.

Optional parts of the skeleton (the queue, the event bus, the data lake) are declared as components in `components.json`. An API that does not need one removes it with `task component:remove` and can restore it later.

**Reason.**

If an AI agent or a new engineer rebuilds the router for each API, every API ends up slightly different, and each rebuild costs review time. Fixing the skeleton means the agent spends effort only on what is new, and anyone who has seen one API built this way can read all of them.

**Try it.** Add a blank line to `src/lib/router.ts` and run `task skeleton:check`. Then undo it.

### 2. A spec in two halves

*Behaviour is written as scenarios, shape is written as a contract, and a tag joins them.*

**Concept.**

A requirement has two parts that different tools check. **Behaviour** is what happens: a duplicate name is refused. **Shape** is what it looks like on the wire: a `409` with a problem body. Feature files (Gherkin) carry the first, an OpenAPI document carries the second.

**Technique.**

*specs/features/catalogue-rules.feature*

```gherkin
@operation:create_beer_v0
Scenario: Two beers cannot share a name
  Given the catalogue has the beer "Morning After", an ipa at 5.6% abv
  When staff add the beer "Morning After", a stout at 7.0% abv
  Then the request is refused because the name is taken
```

The tag `@operation:create_beer_v0` names an `operationId` in `specs/contracts/openapi.v0.yaml`. The `v0` in both is the contract's major version, which every file, path and name carries. Lesson 14 explains why. `task spec:check` enforces the join in both directions: an operation no scenario is tagged for fails, and so does a tag naming an operation that does not exist.

Scenarios are written in the user's words and never mention status codes or JSON. That keeps them readable by whoever owns the requirement, and it leaves shape to the one document that defines it.

**Reason.**

The spec is both the prompt and the test. The files that tell the agent what to build are executed against what it built, so "done" has one answer. A contract alone cannot say that names are unique. Scenarios alone cannot generate types or validate a body. Together they cover each other's gaps, and the tag makes sure neither drifts from the other.

### 3. Standards, and a mock before any code

*The contract is linted against house rules and can be called as a mock while it is still only a file.*

**Concept.**

A contract is a product other teams build against. It should look the same as every other contract in the organisation, and its consumers should be able to judge it before the implementation exists.

**Technique.**

- `task spec:lint` runs Spectral with `rules/house.yaml`: lower snake_case names, an `operationId` and summary on every operation, a documented `400`, every error as `application/problem+json`, and `additionalProperties: false` on request bodies. Warnings fail too.
- Rules for one API go in `.spectral.yaml`, which may make a house rule stricter but never weaker. The lint task refuses a ruleset that drops or softens one.
- `task mock` serves the contract with Prism. `ENV=mock task http` sends the generated requests to it.

**Reason.**

A contract is easier to judge by calling it than by reading it, and it is cheapest to change before anything implements it. Linting as a gate means a contract that breaks a standard cannot be implemented green, so the standard is settled once and stops being a code review topic.

## Part two: the HTTP path

### 4. Generate before you write

*Anything a command can derive from the spec comes from that command.*

**Concept.**

The contract is a single source with many readers. Each reader gets a derived artefact, and none is typed by hand.

```text
specs/contracts/openapi.v0.yaml
 ├─► src/generated/openapi.json   validation inside the Lambda
 ├─► src/generated/api.d.ts       TypeScript types for every operation
 ├─► src/generated/routes.ts      operationId → function
 ├─► src/operations/<id>.ts       a stub per operation (task scaffold)
 ├─► steps/                       a pending step per new sentence
 ├─► http/contract.http           a ready-to-send request per operation
 ├─► API Gateway routes           Terraform reads the YAML directly
 └─► fuzz requests                schemathesis
```

**Technique.**

`task generate` writes `src/generated/`, which is never committed or edited. `task scaffold` writes the stubs once. What is generated and committed, such as `http/contract.http` and the README's API section, has a gate (`http:check`, `readme:check`) that fails when it is out of date and names the task that remakes it.

Terraform does the same thing at deploy time. `infra/main.tf` decodes every `openapi.v*.yaml` and creates exactly one API Gateway route per operation.

**Reason.**

Generated output is identical every time and cannot drift from its source. Rename a field in the contract and the compiler finds every use. The route table cannot list an operation the contract lacks, because nobody wrote the route table. This is also what narrows the agent's job: judgement is used only where no deterministic tool exists.

**Try it.** Open `src/generated/routes.ts` after `task generate`, then compare it with the `operationId`s in the contract.

### 5. A request's journey

*By the time your function runs, the request has been routed, authenticated and validated against the contract.*

**Concept.**

One Lambda serves every operation. API Gateway matches the route and verifies the token. The skeleton's router then holds the request to the contract before passing a typed `Context` to the operation.

**Technique.**

```mermaid
sequenceDiagram
  participant C as Caller
  participant G as API Gateway
  participant R as Router (skeleton)
  participant O as Your operation
  participant D as DynamoDB
  C->>G: POST /v0/beers
  Note over G: route from the contract,<br/>JWT authorizer if secured
  G-->>C: 401 no valid token
  G->>R: event
  Note over R: find operation by route key
  R-->>C: 404 not in the contract
  Note over R: validate path, query, body<br/>with the contract's schemas
  R-->>C: 400 problem, listing each violation
  R->>O: typed Context
  O->>D: store call
  D-->>O: result, or NameTaken
  O-->>R: 201, or throw HttpProblem(409)
  R-->>C: response with api-version header
```

Each dashed arrow back to the caller is a place the request can stop. Only the last two steps involve code you wrote.

*src/lib/router.ts (the order of checks)*

```ts
const operation = operationForRouteKey(event.routeKey);
if (!operation) return problem(404, "Not Found", ...);
if (!handle)    return problem(501, "Not Implemented", ...);   // in the contract, no handler yet
if (operation.secured && !caller) return unauthorized();
// body parsed, then path, query and body validated with the contract's own schemas
if (!checked.ok) return problem(400, "Bad Request", ..., { errors: checked.violations });
return await handle({ ...checked.request, event, caller, log });
```

- **Validation.** Ajv compiles the schemas from `openapi.json`. Path and query values arrive as strings, so they are coerced to the declared types and given their defaults. Bodies are validated as sent.
- **Errors.** One shape for every error: RFC 9457 problem details. An operation throws `new HttpProblem(409, "Conflict", "...")` and the router turns it into the response. Anything else thrown is logged and answered as a bare 500.
- **Sign-in.** The contract's `security` is the only place authentication is declared. Terraform puts a JWT authorizer on exactly those routes, and the router's own check is a second line in case a secured route is ever wired without one.
- **Permission is yours.** The skeleton establishes who is calling. What that caller may do (roles, ownership) is business logic: decide it in the operation from `context.caller` and answer 403 with a problem.
- **Types.** `Context<"create_beer_v0">` gives `body`, `path` and `query` the types generated for that operation.

**Reason.**

Hand-written input checks are where an API and its documentation part ways. Here the 400 responses are the contract's, so they cannot disagree with it, and operations contain no defensive parsing. Authentication declared once means a contract that asks for sign-in cannot be deployed open: Terraform refuses a secured route without a token issuer.

### 6. Operation, domain, store

*Three thin layers, each with one kind of knowledge.*

**Concept.**

| Layer             | Knows about                              | Example                              |
|-------------------|------------------------------------------|--------------------------------------|
| `src/operations/` | HTTP: status codes, headers, problems    | `create_beer_v0.ts`                  |
| `src/domain/`     | The rules, as pure functions             | `nameKey`, `oneDecimal`, `averageOf` |
| `src/store/`      | DynamoDB: keys, transactions, conditions | `putNewBeer`, `applyChanges`         |

**Technique.**

*src/operations/create_beer_v0.ts*

```ts
export async function create_beer_v0({ body }: Context<"create_beer_v0">) {
  const beer: StoredBeer = { id: randomUUID(), name: body.name.trim(), style: body.style,
                             abv: oneDecimal(body.abv), rating_count: 0, rating_total: 0, ... };
  await answering(() => putNewBeer(beer));
  return json(201, toBeer(beer), { location: `/v0/beers/${beer.id}` });
}
```

The store throws its own errors (`NameTaken`, `BeerNotFound`) and knows nothing of HTTP. `answering()` in `shared.ts` is the one place they become a 409 or a 404. The domain types are derived from the generated contract types, so `StoredBeer` is "the contract's Beer, with the rating total instead of the average".

The domain functions carry the awkward details and have unit tests of their own: `oneDecimal(1.15)` must be 1.2 although 1.15 × 10 is 11.499999999999998 in floating point, and `nameKey` folds case so "Straße" and "STRASSE" are the same name.

**Reason.**

The message consumer in lesson 11 calls the same `addRating` store function as the HTTP operation. That works only because the store reports what happened and each entry point decides how to answer. Pure domain functions are also the only code here worth unit testing in isolation. Everything else is proved through the real stack.

### 7. One table, safe under concurrent writes

*Uniqueness, ordering and paging come from key design and conditional transactions.*

**Concept.**

The skeleton gives every API one DynamoDB table with string keys `pk` and `sk` and two general-purpose indexes. The store decides what goes in them. DynamoDB has no unique constraints and no locks, so both are built from conditional writes.

```text
beer       pk = BEER       sk = BEER#<id>
name lock  pk = BEERNAME   sk = <nameKey>        makes names unique
gsi1       gsi1pk = BEERS           gsi1sk = <orderKey>   whole catalogue, in name order
gsi2       gsi2pk = STYLE#<style>   gsi2sk = <orderKey>   one style, in name order
```

**Technique.**

*src/store/beers.ts*

```ts
transact([
  { item: { Put: { Item: { ...lockKey(beer.name), beer_id: beer.id },
                   ConditionExpression: "attribute_not_exists(pk)" } },
    onConditionFailed: new NameTaken() },
  { item: { Put: { Item: { ...beerKey(beer.id), ...indexed(beer), ...beer },
                   ConditionExpression: "attribute_not_exists(pk)" } } },
  { item: outbox(beer_created_v1({ beer_id: beer.id, name: beer.name, ... }, beer.id)) },
])
```

- **Uniqueness.** A second item, the name lock, is put with "must not exist". Two creates of the same name race for it and one loses.
- **Optimistic concurrency.** A rename reads the beer, then writes on the condition that it still has the name that was read. If not, the store throws `Stale` and `retrying()` reads again, with jittered backoff, up to five times.
- **Meaning per condition.** Each item of a transaction says what its failed condition means: an error to report, or `STALE` to retry. A stale read outranks the rest.
- **Paging.** A page is one index query for `limit + 1` items. The extra item is how the store knows there is a next page.
- **The third item.** `outbox(...)` publishes an event as part of the same transaction. Read it as "and announce it" for now. Lesson 12 explains it.
- **Counters.** A rating uses `ADD rating_count :one, rating_total :score`, which is atomic, so the average is computed from whole numbers at read time.

**Reason.**

A Lambda runs many copies at once, so "read, check, write" in application code is a race. The spec says so directly: `concurrency.feature` adds the same name twice at once, renames a beer two ways at once, and sends ten ratings together. Those scenarios only pass if the guarantees are held by the database.

**Try it.** `task features -- specs/features/concurrency.feature`

## Part three: the proof

### 8. Test through the front door

*Scenarios call the built Lambda over HTTP, on a stack your own Terraform created. Nothing is mocked.*

**Concept.**

`task features` bundles the Lambda with esbuild, starts AWS Emulator, runs `terraform apply` on `infra/` against it, and runs Cucumber against the API Gateway URL that comes out. The bundle under test is the file that would be deployed.

**Technique.**

*steps/world.ts*

```ts
async call(method, path, body) {
  const res = await fetch(this.base + path, { ... });
  const match = matchRoute(method, pathname);
  answered.add(`${match.operation.operationId} ${res.status}`);
  const violations = validateResponse(match.operation, res.status, contentType, parsed);
  assert.deepEqual(violations, [], `${method} ${path} broke the contract: ...`);
}
```

- **Every response is checked against the contract**, whatever the step goes on to assert. An undocumented status, a wrong content type or a body off its schema fails the step.
- **Steps use HTTP only.** A `Given` creates its beer through `POST /v0/beers`, never by writing to the table.
- **Scenarios are independent.** A `Before` hook empties the table.
- **No sleeps.** `eventually()` retries an assertion until it passes or times out, so a scenario waits exactly as long as the API takes.
- **Strict.** `cucumber.mjs` sets `strict: true`, so an undefined or pending step fails the run.

**Reason.**

A mocked database passes tests that the real one fails, and the concurrency rules in lesson 7 cannot be tested against a mock at all. Going through API Gateway also tests the routes, the authorizer wiring and the Terraform on every run. The template is honest about the limits: the emulator does not verify token signatures or enforce IAM, and `docs/testing.md` has a table of what each layer proves. Known emulator gaps each have a test, so `task emulator:gaps` reports when one closes.

### 9. Gates that close the loop

*Each gate fails for one reason, and together they check the spec against the code in both directions.*

**Concept.**

Passing scenarios prove the code does what the scenarios say. They do not prove the scenarios cover the contract, or that no dead code is left. Extra gates check the directions a test run cannot.

**Technique.**

| Gate                 | Fails when                                                                   |
|----------------------|------------------------------------------------------------------------------|
| `spec:check`         | An operation has no scenario, or a tag names no operation                    |
| `test:unit` (routes) | An operation has no file, or is still the scaffolded stub                    |
| `features`           | A step is undefined, an assertion fails, or a response breaks the contract   |
| `responses:check`    | The contract documents a response no scenario was answered with              |
| `steps:check`        | A step definition is used by no sentence any more                            |
| `contract:fuzz`      | A generated request gets a 5xx, an undocumented status or an off-schema body |

Read an arrow from A to B as "everything in A must be covered by B". Every pair is checked in both directions, so nothing can exist in one place only.

```mermaid
flowchart TB
  contract["Contract: every operation and response"]
  scenarios["Scenarios: every sentence"]
  code["Code: every operation file and step"]
  contract -->|"spec:check"| scenarios
  scenarios -->|"spec:check, responses:check"| contract
  scenarios -->|"features"| code
  code -->|"steps:check"| scenarios
  contract -->|"routes test"| code
  code -->|"features, contract:fuzz"| contract
```

`task ci` runs them in a fixed order, cheapest first: skeleton, docs, spec, generated files, unit tests, typecheck, Terraform validation, then `acceptance`, which brings up one stack and runs features, the coverage checks and the fuzz run on it. The fuzz seed is fixed, so a failure reproduces.

A green run on the example, selected lines. Each gate reports in one line what it counted, so a pass is as informative as a failure.

![Terminal output of task ci passing on the Beer Catalogue API: skeleton, docs, spec, compat, http, readme, tags and AsyncAPI checks, 151 unit tests, 67 scenarios and 571 steps, then responses, consume, publish and data checks, all ok](../.github/images/task-ci.png)

`task check` is the fast subset for the stage in `.stage` (`template`, `spec`, `implemented`), suitable for a pre-push hook.

**Reason.**

`responses:check` is the notable one. It records every "operation, status" pair the scenarios saw and compares that with the contract. A 409 that is documented but never demonstrated is a promise nobody has tested, so either a scenario is added or the response is removed. With gates this specific, a red run tells the agent exactly what is left, which is why the standing rule is never to weaken a gate to get green.

## Part four: messages and events

### 10. One envelope: CloudEvents under an AsyncAPI contract

*Everything asynchronous, in or out, has the same envelope and a contract of its own.*

**Concept.**

HTTP is one of four interfaces. Messages from a queue, events on a bus and events kept in S3 each have a contract too, and all three are optional components.

The map at the top of the page shows where each one sits. This lesson covers what the three asynchronous ones share, and lessons 11 to 13 take them one at a time.

**Technique.**

In `specs/contracts/asyncapi.v0.yaml`, a `receive` operation is a message the API accepts and a `send` operation is an event it publishes. Every payload extends the skeleton's CloudEvents 1.0 envelope and adds only its own `type` and the shape of `data`.

```text
type: com.example.beer_catalogue.beer.created.v1
      com.<org>.<api>.<thing>.<happened, past tense>.v<major>
```

`src/lib/cloudevents.ts` enforces both directions at runtime. `events.create()` sets `id`, `source`, `time` and the trace, validates the result against the contract, and throws inside the operation if it does not match. `events.parse()` rejects anything received that is not a CloudEvent the contract accepts, before any of your code runs.

The same gates apply as for HTTP: `asyncapi:check`, `asyncapi:lint`, `asyncapi:compat`, and a committed example of every message in `messages/`.

**Reason.**

A standard envelope means subscribers, the queue consumer, the logs and the data lake can all handle any event without knowing its payload: deduplicate by `id`, order by `time`, route by `type`. Validating on create means a malformed event fails in a scenario, in the operation that made it, rather than after the write when it is too late to refuse.

### 11. Messages in, taking effect exactly once

*You write one function per message. The skeleton handles duplicates, retries and poison messages.*

**Concept.**

SQS delivers at least once, so the same message can arrive twice, and two copies can be in flight together. The consumer must make a redelivery harmless and must separate "try again later" from "this will never work".

**Technique.**

*src/consumers/receive_beer_rating_v1.ts (all of your part)*

```ts
export async function receive_beer_rating_v1({ event }: MessageContext<BeerRatingSubmitted>) {
  try {
    await addRating(event.data.beer_id, event.data.score, new Date().toISOString());
  } catch (error) {
    if (error instanceof BeerNotFound) throw new Rejected("there is no such beer");
    throw error;
  }
}
```

The skeleton keeps a claim in the table for each message, keyed on the CloudEvent's source and id. Its three states are the whole mechanism:

```mermaid
stateDiagram-v2
  [*] --> free
  free --> handling: claim (conditional put)
  handling --> done: your function succeeded
  handling --> free: it failed, or threw Rejected
  handling --> free: lease ran out (the delivery died)
  done --> [*]: forgotten after 14 days
  note right of handling: a second delivery now is "busy" and is offered again
  note right of done: a second delivery now is a "duplicate" and is acknowledged
```

Around that function, `src/lib/consumer.ts` does the following for each record:

- **Parse and validate.** Not a CloudEvent the contract accepts: straight to the dead-letter queue with the reason, since retrying cannot help.
- **Claim.** A conditional put of `message#<source>#<id>` in the table. The result is `claimed`, `done` (a duplicate, acknowledge it) or `busy` (another delivery holds it, offer it again). A claim carries a lease equal to the function timeout, so one left by a crashed invocation frees itself.
- **Handle.** Success marks the claim `done` and keeps it for 14 days, the longest SQS can hold a message. `Rejected` dead-letters at once. Any other error releases the claim and reports the message as failed.
- **Partial batch response.** Only failed messages are returned in `batchItemFailures`, so one bad message does not replay the batch. On a FIFO queue, everything after the first failure is also returned, to keep order.

**Reason.**

Idempotency written per consumer is easy to get subtly wrong and tedious to review. Doing it once in the skeleton, keyed on the CloudEvent's `id`, makes every consumer safe by default. The two failure classes matter operationally: a message that can never succeed should reach a person quickly with its reason attached, and should not burn retries first.

**Try it.** With `task dev` running: `task events:tail` in one terminal, then `task queue:send -- beer_rating_submitted_v1` in another. It sends `messages/beer_rating_submitted_v1.json`; edit its `beer_id` to a beer you created, or leave it and find the message on the dead-letter queue with `task dlq:peek`.

### 12. Events out: the transactional outbox

*An event is published if and only if the change it describes was made, because both are one write.*

**Concept.**

Writing to a database and then calling an event bus are two operations. If the process dies between them, either the change has no event or the event describes a change that never happened. The outbox pattern removes the second call: the event is an item in the same transaction as the data.

**Technique.**

*src/lib/outbox.ts*

```ts
export function outbox(event: CloudEvent): TransactItem {
  return { Put: { TableName: tableName,
                  Item: { pk: `outbox#${event.id}`, sk: "event", event, written_at: ... } } };
}
```

The table's stream delivers new `outbox#` items to the forwarder Lambda (`src/lib/forwarder.ts`), which puts each on EventBridge and then deletes the item. It tells two kinds of failure apart:

- **The bus will never take this event** (malformed, too large): it is set aside on an "unpublished" queue with the reason, and the events behind it carry on.
- **Anything that may pass** (throttling, an outage, a missing permission): the forwarder stops and returns that record's sequence number, so the stream starts again from there. Nothing is dropped and nothing overtakes it.

```mermaid
sequenceDiagram
  participant O as Your operation
  participant T as DynamoDB table
  participant F as Forwarder (skeleton)
  participant B as EventBridge bus
  participant Q as Unpublished queue
  O->>T: one transaction: the beer + outbox item
  Note over O,T: both are written, or neither
  T->>F: stream record for the new outbox item
  F->>B: PutEvents
  alt published
    B-->>F: accepted
    F->>T: delete the outbox item
  else the bus will never take it
    B-->>F: refused as invalid
    F->>Q: set aside, with the reason
    F->>T: delete the outbox item
  else it may pass (throttled, down)
    B-->>F: error
    F-->>T: start again from this record
  end
```

The typed functions in `src/generated/events.ts` (`beer_created_v1(data, subject)`) are the only way to make an event, and operations never call the bus.

**Reason.**

The promise to subscribers can then be stated precisely in the contract: delivered at least once, possibly out of order, never for something that did not happen. The last scenario in `events.feature` tests that final clause, since a refused create publishes nothing. `publish:check` closes the loop as `responses:check` does for HTTP: every `send` operation must be seen published by some scenario, and every event seen during the run is validated against the contract.

### 13. Events kept as data

*The event stream becomes a queryable dataset with its own contract, and the data is tested against it.*

**Concept.**

Events are useful long after they are sent. A third contract, `specs/contracts/datacontract.v0.yaml` in the Open Data Contract Standard, says what the data is, who owns it, how sensitive each property is, how long it is kept and how fresh it must be.

**Technique.**

- **Raw copy.** A bus rule sends every event to Firehose, which writes one JSON line per event under `type=<event type>/dt=<date it arrived>/`. This is the audit copy.
- **Compaction.** A daily schedule runs the compactor Lambda. For each event type it rewrites the last three days as one Parquet file per day the events *happened*, typed by the contract, with each `id` once.
- **Idempotent by construction.** Rewriting a day yields the same file, so a rerun is harmless and a late event is picked up by the next run.
- **Derived, then owned.** `task data:generate` writes the schema from the AsyncAPI contract. The owner adds what only they can say: classification, retention, latency, quality rules.
- **Tested where it lies.** `data:test` runs after the scenarios, on the events they published. Every one must have landed in the bucket and match the contract, raw and in Parquet.

Terraform reads the contract too: the bucket location, lifecycle rules and the threshold of the freshness alarm come from it.

**Reason.**

Analysts are consumers like any other, and a silent schema change breaks them the same way. Giving the data a versioned contract and a compat gate applies the HTTP discipline to it. Splitting raw from Parquet separates two jobs: at-least-once delivery lands duplicates in the raw copy, and compaction is where they are removed.

**Try it.** `task data:compact`, then `task data:query -- "select * from beer_rated_v1"`

## Part five: living with it

### 14. Versions side by side

*A breaking change is a new major's file beside the old one, served by the same stack over the same data.*

**Concept.**

Consumers do not move the day a new version ships. So each contract is a file per live major, and anything two majors could share a name in carries the major: paths under `/v2`, `operationId`s ending `_v2`, so `src/operations/create_beer_v2.ts` and `@operation:create_beer_v2`.

**Technique.**

| The change                                                          | What `spec:compat` requires                         |
|---------------------------------------------------------------------|-----------------------------------------------------|
| Breaking: a removed property, a new required field, a tighter limit | A new major file (a new minor while the API is 0.x) |
| Additive: a new operation or optional property                      | A new minor                                         |
| Clarifying: descriptions, examples                                  | A new patch                                         |

The gate diffs each major against the last published one (the default branch, or the previous commit on it) with oasdiff, and refuses a breaking change to a published major.

A rule can also change while the shape stays the same, and no contract diff can see that. So the gate also lists every existing scenario that was changed or removed and demands at least a new minor. Whether consumers can observe the difference is a person's call. The gate makes sure the call is made in the open.

Every response carries an `api-version` header and the request log records it, so the logs show who still calls an old major. Retiring one takes two published steps: mark it deprecated, then delete the file.

**Reason.**

Breaking a consumer by accident is the most expensive mistake an API can make and the easiest to slip through review. Making the version number a checked claim about the diff turns it into something that cannot be merged without a deliberate decision. Events and data use the same scheme, with `.v2` types published alongside `.v1`.

### 15. Requirements with exactly one home

*A non-functional requirement is written once, in the file the stack is built from, and something enforces it.*

**Concept.**

"99.9% available" in a wiki page drifts from what is deployed. Here each such requirement lives in a file that Terraform reads, with a gate, test or alarm holding the API to it.

**Technique.**

| Requirement                       | Home                                   | Held by                                                                              |
|-----------------------------------|----------------------------------------|--------------------------------------------------------------------------------------|
| Availability, latency             | `specs/slos/*.yaml` (OpenSLO)          | `slo:check`; the `api-5xx` and latency alarms take their thresholds from it          |
| Rate limit                        | `x-rate-limit` in the OpenAPI file     | API Gateway throttling; a scenario that floods the route and expects documented 429s |
| Retention, freshness, sensitivity | The data contract                      | Lifecycle rules, the freshness alarm, `data:lint`                                    |
| Monthly cost                      | `infra/budget.auto.tfvars.json`        | An AWS budget alerting at 80% spent and 100% forecast                                |
| Ownership                         | `infra/tags.auto.tfvars.json`          | `tags:check`; nothing applies while it is empty                                      |
| Recovery                          | Fixed: point-in-time recovery, 35 days | A Terraform plan test                                                                |

Lesson 17 follows two of these rows, ownership and the alarms, into production.

**Reason.**

One home per fact is the documentation rule for the whole template: prefer something executable, since a gate or an alarm cannot go stale the way prose does. It also keeps the owner's decisions visibly theirs. Tags and budget start empty and block a deploy until a person fills them in, and the agent is told to ask and never guess.

### 16. Logs and traces

*One trace id runs from a request, through its log lines, to the events it publishes and the messages they become.*

**Concept.**

The stack from part four is a chain: a request, a table write, a stream, a bus, a queue, a consumer. When something goes wrong the question is "what caused this?", and the answer crosses several functions. Logging and tracing are in the skeleton so every API answers it the same way.

**Technique.**

- **Structured logs.** `src/lib/log.ts` writes one JSON object per line in OpenTelemetry's log data model: `Timestamp`, `SeverityText`, `Body`, `TraceId`, `SpanId`, `Resource` and `Attributes`.
- **One line per request.** The router logs every request once with `request_id`, `operation_id`, `status`, `duration_ms` and `api_version`, whatever handled it. Operations get `context.log`, which carries the same request id.
- **Trace context.** `src/lib/trace.ts` continues an incoming W3C `traceparent` header or starts a new trace. `events.create()` stamps it on every event, the forwarder logs under the event's trace, and the consumer continues the trace of the message it receives.
- **The same outcome words.** The consumer logs each message as `handled`, `duplicate`, `busy`, `failed` or `dead_lettered`. The forwarder logs each event as `published`, `set_aside` or `retrying`.

```text
fields @timestamp, Attributes.operation_id, Attributes.status, Attributes.request_id, TraceId
| filter SeverityText = "ERROR" or Attributes.status >= 500
| sort @timestamp desc
```

**Reason.**

Because the fields are fixed, one CloudWatch Logs Insights query works on every API, and searching for a `TraceId` finds everything a request caused, events and messages included. Using an open format means any OpenTelemetry pipeline can read the lines as they are. The next lesson depends on this: every runbook entry starts from the query above.

### 17. Tags, descriptions, alarms and runbooks

*Every resource says whose it is and what it is, and every alarm says what is wrong and where to read what to do.*

**Concept.**

In an AWS account shared by many APIs, the person looking at a queue, a bill or a 3am notification usually did not build the thing. The stack has to answer four questions from the resource itself: who owns this, what is it for, what has gone wrong, and what do I do now.

**Technique.**

**Tags: whose it is.** `infra/tags.tf` puts the same tags on every resource.

| Tag              | Value                              | Comes from                                            |
|------------------|------------------------------------|-------------------------------------------------------|
| `domain`, `team` | Who owns the API                   | `infra/tags.auto.tfvars.json`, committed by the owner |
| `service`        | The stack's name                   | `NAME` at deploy                                      |
| `repo`           | The repository's URL               | Read from the git remote, never typed                 |
| `environment`    | `dev`, `test`, `staging` or `prod` | Only when the stack's name ends with one              |

- The AWS provider's `default_tags` adds them to everything. A resource of another provider must be given `local.tags` by name, and `task tags:check` fails for any resource that could carry tags and would not.
- `domain` and `team` ship empty, and a Terraform validation refuses to apply while either is blank. That holds for the local stack too, not only for AWS.
- A resource group named after the stack gathers everything with its `service` tag. `ENV=aws task resources` lists it by service, and the budget counts cost against the same tag.

**Descriptions: what it is.** Every resource type that accepts a description has one written for a person reading the console, for example "Answers every request to the my-api API, behind its API Gateway." `test/descriptions.test.ts` fails for one that is silent.

**Alarms: what is wrong.** The baseline is in `infra/alarms.tf`, and each optional component keeps its own alarms beside what they watch.

*infra/alarms.tf*

```hcl
resource "aws_cloudwatch_metric_alarm" "lambda_errors" {
  alarm_name        = "${var.name}-lambda-errors"
  alarm_description = "The Lambda failed: an unhandled error, a timeout or out of memory. Find the request in its logs by request_id. Runbook: ${local.docs}/runbook.md#lambda-errors"
  threshold         = 1          # any error in five minutes
  alarm_actions     = local.alarm_action
  ok_actions        = local.alarm_action   # it also says when it recovers
}
```

| Watches        | Alarms                                                                                                                                   |
|----------------|------------------------------------------------------------------------------------------------------------------------------------------|
| The API        | `lambda-errors`, `lambda-throttles`, `lambda-duration`, `api-5xx`, `api-latency`, `latency-<operationId>`, `table-throttles`, the budget |
| Messages in    | `queue-age`, `dead-letters`, `consumer-errors`, `consumer-throttles`                                                                     |
| Events out     | `outbox-age`, `unpublished`, `forwarder-errors`, `event-delivery-failed`                                                                 |
| Events as data | delivery, freshness, rule, compaction                                                                                                    |

All of them notify one SNS topic. Pass `-var alarm_email=...` or `-var alarm_topic_arn=...` at deploy to route it. With neither, the stack creates a topic you can subscribe a chat or on-call tool to.

**Runbook: what to do.** The link at the end of each description is built from the `repo` tag, so it opens `docs/runbook.md` in the repository the stack was deployed from, at the section named after the alarm. The same test checks that every alarm has a description and a link of that form. Each entry has the same three parts:

```text
### lambda-errors
**Means**   an invocation failed outright. Callers got a 5xx.
1. 2. 3.    numbered checks, starting from one Logs Insights query
**Usually** a bug on an input no scenario covers. Reproduce it with a
            feature scenario first, then fix.
```

Every entry starts from the same log query, which works because the logs have the same fields in every API (lesson 16). The runbook also covers what has no alarm, such as restoring the table to a point in time.

**Reason.**

The four questions are answered by construction, where a wiki page would need someone to keep it current. The repository URL is derived once and reused as a tag and as the base of every runbook link, so an alarm email leads to the right document for that stack without anyone maintaining the link.

Thresholds are strict on purpose: a new API should be quiet, and an alarm people learn to ignore is worse than none. These alarms cover the platform only. Alarms on business outcomes, such as orders failing, are yours to add. The runbook's usual last step sends you back to lesson 19: a production failure becomes a scenario first, then a fix.

**Try it.** `task tags` shows what a stack would carry and which tags are not yet set. With `task dev` running, `task resources` lists everything the stack created.

### 18. Deploying

*Deployment is opt-in, stores no keys, and ships the exact bundle the gates passed.*

**Concept.**

Everything up to here runs without an AWS account. Deploying is a separate, deliberate step, and its guard rails are part of the skeleton so every API has the same ones.

**Technique.**

- **From your machine.** `task deploy NAME=my-api` applies `infra/` with the credentials in your shell. It refuses to run while `AWS_ENDPOINT_URL` points at an emulator.
- **From CI, once switched on.** The `deploy` job in the workflow is skipped until the repository variable `AWS_DEPLOY_ROLE_ARN` is set. Then it deploys `main` after `task ci` passes.
- **Keyless deploys.** `task aws:bootstrap` creates a role that GitHub Actions assumes through OIDC, limited to this repository's `main` and this stack's resources. No access keys are stored.
- **Permissions boundary.** The deploy role can only create roles that carry a boundary, so a change to `infra/` cannot grant a function more than the stack's own table, queues, bus and logs.
- **Deploy what was tested.** The deploy job runs `task deploy:built`, which builds nothing, so no dependency code runs with AWS credentials.

**Reason.**

Long-lived access keys in CI are the usual way a pipeline leaks an account. OIDC removes the key, and the boundary limits what a careless or malicious change to `infra/` could grant itself. Deploying the tested bundle closes the gap between what the gates passed and what runs.

### 19. The change loop

*Every change takes the route the first build took: spec first, then implementation, and the gates say when it is done.*

**Concept.**

A new feature, a changed rule, a bug fix and a removal are all the same kind of change. A bug is a scenario that is missing or wrong. Nothing changes in the code alone.

**Technique.**

```sh
/write-spec       agree the behaviour; features first, then the contract; try it on the mock
task scaffold     types, routes, stubs and pending steps follow from the spec
task ci           red, and it says exactly where
/implement-api    steps, then operations, until task ci exits 0
```

The two skills divide the authority. In `write-spec` the user owns the requirements: the agent asks, proposes and writes only what is confirmed. In `implement-api` the spec is read-only: the agent may not edit a scenario to make it pass, weaken a gate or touch the skeleton. `AGENTS.md` states the same rules for any coding agent.

Removal uses the gates in reverse. Delete the scenarios and the contract entry, and `steps:check` and the typechecker name the code that is now unused.

**Reason.**

A change made in the code first has no scenario that proves it and no contract that documents it, so the next person or agent has nothing to check it against. Keeping the spec ahead of the code is what lets all the earlier lessons hold over time: the generators have a source, the gates have a reference, and the repository keeps describing the API that is running.

**Try it.** In the example, add a scenario for a rule that does not exist yet, run `task ci`, and read what it asks for.

## Where to go deeper

- [The spec](../docs/spec.md): contracts, standards and versioning.
- [Testing](../docs/testing.md): every gate, and the emulator.
- [Events as data](../docs/data.md): the data contract.
- [Deploying](../docs/deploying.md) and the [runbook](../docs/runbook.md): production.
- [CONTRIBUTING.md](../CONTRIBUTING.md): the route each kind of change takes.
