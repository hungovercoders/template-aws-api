# 11. Running it

> After this lesson you can say what a service needs before it is fit to
> run: logs you can query, alarms someone can act on, and targets its owner
> chose.

## The problem

Shipping is not the end. A service that works on the day it is deployed will
one day fail at night, and what happens next was decided long before. Either
somebody is told, knows what the alert means and has steps to follow. Or
nobody is told, or they are told so often they have stopped listening, or
the alert says only that something somewhere is red.

Most services gain their monitoring after their first incident. That is the
expensive way round.

## The practice

- **Structured logs**, so a question about production is a query, not a
  search through text.
- **One trace id through everything** a piece of work touches.
- **Alarms that are few, strict and actionable.** Each has a runbook entry.
- **Service-level objectives** (SLOs) chosen by the owner and written down,
  so "is it healthy?" has a number.
- **Limits**, so one caller cannot exhaust the service or the budget.

And all of it present from the first deploy, as part of what a service *is*.

## How the template does it

### Logs you can query

Every log line is one JSON object in OpenTelemetry's log format. The router
writes a line for every request, with no code from you:

| Field | Tells you |
| --- | --- |
| `operation_id` | Which operation of the contract was called |
| `status`, `duration_ms` | How it went |
| `api_version` | Which major served it, so you know who still uses an old one |
| `request_id` | The request, to join with any error it caused |
| `TraceId` | Everything that request caused, across services |

An operation gets the same logger in its context, so its own lines join to
the request. "Which operation is failing, for whom, since when?" is one
query.

### One trace, end to end

A request's trace id is carried onto every log line it writes and every
event it publishes. A consumer that receives the event carries it on
([lesson 6](06-events.md)). When something goes wrong three services away
from the original request, one id finds the whole story.

### Alarms, each with a way out

Every stack is deployed with the same baseline of alarms, and each optional
component adds its own beside the thing it watches:

| Watching | Alarms for |
| --- | --- |
| The API | Server errors, latency |
| The function | Errors, throttling, running close to its timeout |
| The table | Throttled reads or writes |
| The queue | Messages on the dead-letter queue, messages waiting too long |
| Events | Events waiting to be published, events the bus refused |
| Data | Events arriving late in S3, the daily compaction failing |
| Cost | 80% of the monthly budget spent, or the month forecast to exceed it |

Two decisions make these worth having.

**Each alarm links to its runbook entry.** The alarm's description says what
is wrong and ends with a link to a section of `docs/runbook.md` in the
repository the stack was deployed from. Every entry has the same shape: what
the alarm means, numbered steps starting from a log query, and what the cause
usually is. The person woken at night starts from instructions.

**Thresholds are strict on purpose.** A new API should be quiet. An alarm
that fires often is one people learn to ignore, which is worse than having
none. These cover the platform. Alarms on business outcomes, such as orders
failing, are the owner's to add.

### Targets the owner chose

How well the API must serve is in `specs/slos/`, one file per objective, in
the [OpenSLO](https://github.com/OpenSLO/OpenSLO) standard. The example
promises this of listing beers:

```yaml
objectives:
  - displayName: 99% of listings answered within 500 ms
    op: lte
    value: 500
    target: 0.99
```

That file is not documentation. It **sets the alarm's threshold**. Change
the objective and the alarm moves with it. A gate, `slo:check`, refuses an
objective the alarms cannot measure or one that names an operation the
contract lacks. Without SLOs, the template's own defaults stand.

These are non-functional requirements, and like every other requirement
they are the owner's to state. The `write-nfrs` skill asks for each one,
how available, how fast, how long data is kept, what it may cost, and writes
it once, into the single place the template acts on.

### Limits in the contract

Without a limit, a caller can make the API do, and cost, as much as the
account allows. The limit is part of the contract, where callers can read
it:

```yaml
x-rate-limit:
  requests_per_second: 20
  burst: 40
```

API Gateway applies it and answers `429` beyond it. Every operation
documents that `429`, and a scenario proves it.

## Try it

Open `docs/runbook.md` in the example and pick any alarm. Ask of its entry:
could someone who has never seen this service follow it at 3 a.m.? Then find
that alarm in `infra/alarms.tf` and read its description. It ends with a
link to the entry you just read.

Next, read the objectives in `specs/slos/`, and see where they are used:

```sh
task slo:check
grep -n "slos" infra/alarms.tf
```

Last, with `task dev` running, see the limit hold. The example has a
scenario for it: read `specs/features/rate-limit.feature`.

## Why it is worth it

- **Incidents start from instructions**, not from archaeology.
- **Health is a number the owner chose**, so "is it good enough?" has an
  answer both sides agreed in advance.
- **A quiet system stays trusted.** When it does alert, people act.
- **None of it is extra work per API**, because it ships with the skeleton.

The cost: strict thresholds will sometimes fire for something harmless.
Treat each as a prompt to fix the cause or change the objective openly, not
to mute the alarm.

## Check yourself

<details>
<summary>Why should every alarm have a runbook entry?</summary>

An alarm with no next step transfers a problem without helping to solve it.
The entry turns "something is wrong" into steps the on-call person can take.
</details>

<details>
<summary>The owner decides listings must answer within 300 ms, not 500.
What changes?</summary>

The SLO file. The alarm's threshold follows from it.
</details>

<details>
<summary>Why is the rate limit in the contract, not only in the
infrastructure?</summary>

Because it is a promise to callers. They need to read it where they read
everything else about the API, and it is versioned with the contract.
</details>

Next: [Working with an AI agent](12-agents.md).
