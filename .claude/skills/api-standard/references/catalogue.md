# The API standard's requirements

Generated from `assets/api.json` (version 0.1.0) by `task standard:docs`;
edit the JSON, never this file. MUST requirements need a task or a waiver
with a reason; SHOULD requirements need one too, so a gap is a decision.

## core: every API

| Id | Level | Requirement | Evidence |
|---|---|---|---|
| API-CON-001 | MUST | The HTTP contract is an OpenAPI 3.1 document per live major version, and every path is served under /v<N>. | lint: the contract validates and each path starts with its major |
| API-CON-002 | MUST | A change to a published contract is classified as additive or breaking, and info.version moves to match; a breaking change is a new major beside the old one. | gate: the compatibility gate compares the contract with the last published one |
| API-CON-003 | MUST | Every operation has an operationId and a one-line summary. | lint: house rules |
| API-CON-004 | MUST | Names the API chooses are lower snake_case: properties, path and query parameters, operationIds, path segments and string enum values. Schema names are PascalCase. | lint: house rules |
| API-CON-005 | MUST | Request body objects are closed (additionalProperties false), so unknown fields are refused rather than ignored. | lint: house rules |
| API-CON-006 | MUST | Every operation documents 400. | lint: house rules |
| API-CON-007 | SHOULD | Every documented response has an example, so mocks and the conformance suite can use it. | lint: a contract rule |
| API-BEH-001 | MUST | The behaviour is written as Gherkin feature files, and every operation is covered by at least one tagged scenario. | gate: the spec gate maps operations to scenarios |
| API-BEH-002 | MUST | Every scenario passes in strict mode, with no pending or undefined steps, against the built API running on its real runtime. | gate: the feature run |
| API-BEH-003 | MUST | Scenarios reach the API only through its public interface; a step never reads the store or imports the implementation. | gate: the step check or review of the step definitions |
| API-BEH-004 | MUST | Every response the contract documents is returned to at least one scenario. | gate: the documented-responses gate after a full feature run |
| API-BEH-005 | SHOULD | Every step definition is used by a sentence in the feature files. | gate: the unused-steps gate |
| API-REQ-001 | MUST | A request that breaks the contract is refused with 400 before any business logic runs. | http: a malformed body and an unknown field each get 400 |
| API-REQ-002 | MUST | Every 4xx and 5xx response is application/problem+json (RFC 9457). | http: each refusal in the suite carries a problem body |
| API-REQ-003 | MUST | Every response conforms to the contract. | gate: the feature run validates each response, and a contract fuzz run with a fixed seed |
| API-REQ-004 | SHOULD | An operation that is in the contract but not built yet answers 501 rather than 404. | http: a request to a scaffolded operation |
| API-SEC-001 | MUST | An operation the contract secures refuses a request with no credentials or bad ones with 401. | http: a request with no token and one with a bad token |
| API-SEC-002 | MUST | Where objects belong to a caller, a caller can read or change only their own (no broken object-level authorisation). | scenario: a second caller is refused another caller's object |
| API-SEC-003 | MUST | Rate limits are declared in the contract (x-rate-limit) and enforced, answering 429 once a caller passes them. | http: calls past the limit get 429 |
| API-SEC-004 | MUST | An error response never carries a stack trace, an internal message or another caller's data. | http: a forced error's body |
| API-SEC-005 | SHOULD | Responses set X-Content-Type-Options nosniff, and CORS allows only the origins the API names. | http: the headers of any response and a preflight from an unnamed origin |
| API-OPS-001 | MUST | Availability and latency objectives are written as OpenSLO documents the platform can measure. | gate: the SLO gate validates each objective |
| API-OPS-002 | MUST | Each non-functional requirement (retention, freshness, sensitivity, rate, availability, latency, recovery, cost) is written once, in the home that acts on it. | gate: write-nfrs traces each requirement to what proves it |
| API-OPS-003 | MUST | Every request is logged as one structured line with a trace id, and an unexpected error is logged without leaking to the caller. | scenario: a request's log line and a forced error |
| API-OPS-004 | MUST | The stack's owner (domain and team) is recorded before anything is deployed. | gate: the owner or tags gate |
| API-OPS-005 | SHOULD | A request file for every operation is generated from the contract and committed, and kept in step with it. | gate: the generated .http check |
| API-OPS-006 | MUST | The whole definition of done runs as one command, locally and in CI, with no cloud account. | gate: task ci |

## asyncapi: an API that receives messages or publishes events

| Id | Level | Requirement | Evidence |
|---|---|---|---|
| API-EVT-001 | MUST | Messages received and events published are described by an AsyncAPI 3 document per live major, held to its own compatibility rules. | gate: the AsyncAPI lint and compatibility gates |
| API-EVT-002 | MUST | Every message and event is a CloudEvent, and every example in the AsyncAPI document validates against its schema. | gate: the AsyncAPI examples gate |

## consume: an API that takes messages from a queue

| Id | Level | Requirement | Evidence |
|---|---|---|---|
| API-EVT-003 | MUST | Each received message is handled idempotently, and one that keeps failing lands on a dead-letter queue that can be redriven. | scenario: a duplicate message and a poison message |

## publish: an API that publishes events

| Id | Level | Requirement | Evidence |
|---|---|---|---|
| API-EVT-004 | MUST | An event is recorded in the same transaction as the change that causes it (an outbox), never sent directly by the operation. | scenario: a change and its event are both present or both absent |

## data: an API whose events are kept as data

| Id | Level | Requirement | Evidence |
|---|---|---|---|
| API-EVT-005 | MUST | Events kept as data are described by an ODCS data contract, linted, version-checked and tested against the landed data. | gate: the data contract lint, compatibility and test gates |
