# The practices at a glance

Every practice in the course, where it lives in the template, and what
holds it in place. A practice with nothing in the last column is advice. In
the template, each has something.

## Requirements

| Practice | In the template | Held by |
| --- | --- | --- |
| Spec first | `specs/` is the requirement, and read-only while implementing | `AGENTS.md`, `task ci` |
| Behaviour as examples (BDD) | `specs/features/*.feature`, in Gherkin | `features` |
| Every operation has a scenario | `@operation:<operationId>` tags | `spec:check` |
| Every documented outcome is shown | Recorded while the scenarios run | `responses:check` |
| The owner decides, tools ask | `write-spec` and `write-nfrs` skills | Tags and budget must be set before anything is applied |
| A bug is a missing scenario | Scenario first, then the fix | The scenario stays in the suite |

## Contracts

| Practice | In the template | Held by |
| --- | --- | --- |
| Contract-first HTTP | `specs/contracts/openapi.v<N>.yaml` | `spec:lint`, `spec:check` |
| Validation at the edge | The router validates path, query and body | Generated from the contract |
| One error format | RFC 9457 problem documents | `spec:lint`, response checks |
| Shared standards | `rules/house.yaml` | `spec:lint`: warnings fail |
| Contracts for messages and events | `asyncapi.v<N>.yaml`, CloudEvents | `asyncapi:lint`, `asyncapi:check` |
| Contract for data | `datacontract.v<N>.yaml`, ODCS | `data:lint`, `data:check`, `data:test` |
| Usable before it is built | `task mock`, `http/contract.http`, `messages/` | `http:check`, `asyncapi:examples:check` |

## Change

| Practice | In the template | Held by |
| --- | --- | --- |
| Semantic versioning | `info.version` in each contract | `spec:compat`, `asyncapi:compat`, `data:compat` |
| Never break in place | A file per major, all served at once | `spec:compat` refuses a breaking change to a published major |
| Behaviour changes are visible | Changed scenarios are listed | `spec:compat` |
| Deprecate, then remove | `deprecated: true`, published, then deleted | `spec:compat` |
| Know who uses a version | `api-version` header and log field | The router |

## Integration

| Practice | In the template | Held by |
| --- | --- | --- |
| Idempotent consumers | The skeleton records each message `id` | A scenario delivers a duplicate |
| Retries and a dead-letter queue | SQS redrive, partial batch responses | Terraform, `consume:check` |
| Reject what can never work | `throw new Rejected(reason)` | Scenarios |
| Transactional outbox | `outbox(event)` in the write's transaction | There is no other way to publish |
| Honest delivery promises | At least once, possibly out of order | Stated in the contract |
| Events are facts | Past-tense, versioned types | `asyncapi:lint` |
| Every event is specified | A scenario per event | `publish:check` |
| Trace through everything | W3C trace context on logs and events | The skeleton |

## Testing

| Practice | In the template | Held by |
| --- | --- | --- |
| Test the shipped artefact | Scenarios call the built Lambda through API Gateway | `features` |
| Real infrastructure definitions | `infra/` applied to AWS Emulator | Every test run |
| Nothing mocked | A local AWS, not stubs | By construction |
| Every response held to the contract | In every scenario | `features` |
| Fuzz from the contract | Generated requests, fixed seed | `contract:fuzz` |
| Test the data | The files in S3 against the data contract | `data:test` |
| Know the gaps | A gap list, each with a test | `emulator:gaps` |
| Check the deployed system | Smoke test after deploy | The deploy job |

## Delivery

| Practice | In the template | Held by |
| --- | --- | --- |
| One definition of done | `task ci` | CI runs the same gates |
| Fast feedback first | `task check`, the pre-push hook | Stages in `.stage` |
| The skeleton is fixed | `skeleton.lock` | `skeleton:check` |
| Generate before you write | `task generate`, `scaffold`, `http:generate` | `http:check`, `readme:check` |
| No leftovers | Unused steps are reported | `steps:check` |
| Infrastructure as code, one definition | `infra/`, local and AWS | `infra:validate` |
| No stored keys | GitHub OIDC | The bootstrap |
| A ceiling on permissions | A permissions boundary | The deploy role can only create roles that carry it |
| Deploy what was tested | The deploy job builds nothing | The pipeline |
| Everything owned | Tags on every resource | `tags:check` |
| Everything budgeted | An AWS budget per stack | Nothing is applied without one |
| Everything pinned | Exact versions, locked | `pins:check` |
| Protect the data | Deletion protection, point-in-time recovery | Terraform, `task destroy` refuses |

## Operation

| Practice | In the template | Held by |
| --- | --- | --- |
| Structured logs | OpenTelemetry log records, one per request | The router |
| Actionable alarms | A baseline per stack, per component | Terraform |
| A runbook entry per alarm | `docs/runbook.md`, linked from each alarm | The alarm's description |
| Objectives the owner chose | `specs/slos/`, OpenSLO | `slo:check`: they set the thresholds |
| Rate limits | `x-rate-limit` in the contract | A scenario, and API Gateway |

## Working with agents

| Practice | In the template | Held by |
| --- | --- | --- |
| The spec is the prompt | `specs/` | `task ci` |
| Separate deciding from building | `write-spec`, `implement-api` | Each skill's limits |
| Limits, not hopes | `AGENTS.md` | A gate behind each rule |
| Never weaken a gate | `AGENTS.md` | Review, and the skeleton lock |
| Current knowledge on hand | Copied, pinned skills | `skills:check` |
| Short, owned documents | A line budget, and a named reader | `docs:check` |
