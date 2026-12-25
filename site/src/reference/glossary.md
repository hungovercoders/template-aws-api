# Glossary

Terms the course uses, in the sense it uses them.

**Additive change.** A change to a contract that cannot break an existing
consumer, such as a new operation or a new optional property. It needs a new
minor version. See [lesson 4](../course/04-change.md).

**AsyncAPI.** The standard for describing messages and events, as OpenAPI
describes HTTP. See [lesson 5](../course/05-messages.md).

**At least once.** A delivery promise: a message or event will arrive, and
may arrive more than once. The receiver tells a repeat by its `id`.

**AWS Emulator.** A local copy of AWS's service APIs. The template applies
its Terraform to it to run and test the API with no AWS account. See
[lesson 8](../course/08-testing.md).

**BDD (behaviour-driven development).** Writing each rule as an example in
plain sentences that a tool can run. See
[lesson 2](../course/02-behaviour.md).

**Breaking change.** A change after which an existing consumer can fail. It
needs a new major version, served beside the old.

**CloudEvents.** A standard envelope for events: `id`, `type`, `source`,
`time`, and the payload in `data`. Every message in and event out is one.

**Component.** An optional part of the template: taking messages, publishing
events, or keeping events as data. One that is not needed is removed with
its infrastructure, alarms and documentation.

**Contract.** A machine-readable description of an interface that both sides
rely on: OpenAPI for HTTP, AsyncAPI for messages and events, a data contract
for data.

**Data contract.** A description of a data product: its schema, owner,
sensitivity, location, retention and freshness. The template uses the Open
Data Contract Standard (ODCS). See [lesson 7](../course/07-data.md).

**Dead-letter queue.** Where a message goes when it cannot be handled, so it
does not block the rest and a person can look at it.

**Dual write.** Saving a change and publishing an event as two separate
steps, so one can succeed while the other fails. The problem the outbox
solves. See [lesson 6](../course/06-events.md).

**Fuzzing.** Generating many requests from the contract, valid and invalid,
to find failures nobody wrote a test for.

**Gate.** An automated check that passes or fails, for one reason. Done
means every gate passes. See [lesson 9](../course/09-gates.md).

**Gherkin.** The Given, When, Then format scenarios are written in.

**House rules.** Contract standards shared by every API built on the
template, in `rules/house.yaml`.

**Idempotent.** Having the same effect whether done once or several times.
A consumer of a queue must be.

**Major, minor, patch.** The three parts of a semantic version: breaking,
additive, clarifying.

**OIDC.** The mechanism by which GitHub proves a job's identity to AWS, so
the job receives short-lived credentials and no key is stored. See
[lesson 10](../course/10-deploying.md).

**OpenAPI.** The standard for describing an HTTP API.

**Operation.** One thing the API does: an HTTP method on a path, a message
received, or an event published. Each has an `operationId`, and its code is
one function named after it.

**Outbox.** A record of an event, written in the same transaction as the
change it describes, and published afterwards. It guarantees an event exists
if and only if the change was made.

**Permissions boundary.** A limit on the most a role can ever be allowed,
whatever its own policies say.

**Problem document.** The standard JSON shape for an HTTP error, from
RFC 9457.

**Runbook.** The steps to take when an alarm fires. One entry per alarm.

**Scenario.** One example of behaviour, in Gherkin, tagged with the
operation it describes.

**Skeleton.** Everything in the template that is the same for every API:
router, validation, test harness, gates, pipeline, Terraform. Fixed by
`skeleton.lock`.

**Skill.** Instructions an AI agent loads for one kind of task, such as
writing a spec.

**SLO (service-level objective).** A measurable target for how well a
service must serve, such as "99% of listings within 500 ms". See
[lesson 11](../course/11-operating.md).

**Smoke test.** A short check of a deployed system's main flow.

**Spec.** The whole requirement: the scenarios, the contracts and the SLOs,
in `specs/`.

**Stage.** How far a repository has come: `template`, `spec` or
`implemented`. It decides which fast gates `task check` runs.

**Step definition.** The code that turns one sentence of a scenario into
calls on the running API.
