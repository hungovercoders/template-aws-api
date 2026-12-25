# What the template is

> After this page you can say what the template gives you, what you write
> yourself, and why it is a template and not a prompt.

`template-aws-api` is a starting point for an API on AWS Lambda. You write
only what makes the API yours:

- **what it does**, as scenarios in plain language, and
- **what it looks like**, as contracts.

Everything every API needs is already there: the router, request validation,
the test harness, the pipeline and the Terraform. An AI coding agent, or you,
then writes the business logic until every check passes.

## Who writes what

| You bring | The template has | Written from the spec |
| --- | --- | --- |
| The HTTP contract and the scenarios | The Lambda, router, validation, test harness, CI and Terraform | One function per operation, and the glue for your sentences |
| A contract for messages and events, if the API has them | The queue, the outbox and the event bus | One function per message, and one line where an event is published |
| A data contract, if events are kept | The bucket, delivery, daily compaction and the data test | Nothing |
| Who owns it, and its budget | Tags on every resource, and a budget alarm | Nothing |

The middle column is called the **skeleton**. It is the same for every API
built on the template, and a check fails if it is changed by accident
([lesson 9](../course/09-gates.md)).

## The architecture

One service. Every way in and out of it is described by a contract.

```text
  API callers                        Other services
       |  HTTP (OpenAPI)                   |  messages (AsyncAPI)
       v                                   v
  API Gateway                          SQS queue ---> dead-letter queue
       |                                   |
       v                                   v
  Lambda: your operations          Lambda: your consumers
       |                                   |
       +----------------+------------------+
                        v
        DynamoDB: your data and the outbox
                        |  stream
                        v
                Lambda: forwarder
                        |  events (AsyncAPI, CloudEvents)
                        v
                 EventBridge bus ---> Subscribers
                        |
                        v
     Firehose --> S3: raw JSON --> daily Parquet ---> Analysts (data contract)
```

| Interface | Direction | Its contract | Optional |
| --- | --- | --- | --- |
| HTTP API | in and out | OpenAPI | no |
| Messages from a queue | in | AsyncAPI, a `receive` operation | yes |
| Events on a bus | out | AsyncAPI, a `send` operation | yes |
| Events as data in S3 | out | A data contract (ODCS) | yes |

The three optional parts are **components**. An API that does not need one
removes it, with its Terraform, alarms and documentation, and can bring it
back later: `task component:list`.

## Why a template, not a prompt

You could ask an AI agent to build all of this from nothing. It would
produce something, and it would be slightly different every time. The
template takes the opposite view:

- **Known problems stay solved.** A router, a test harness and a pipeline are
  the same for every API. Building them again costs tokens and review time on
  every project, and each new copy has its own bugs.
- **The spec is the prompt and the test.** The files that say what to build
  are run against what was built, so "done" has one answer.
- **Generate before you write.** Anything a command can derive from the spec,
  such as types or the route table, comes from that command. It is identical
  every time and cannot drift.
- **Every API looks the same.** Once you have read one, you can find your way
  around all of them.

The effect is that human attention, and the agent's, goes only where the
work is new: the rules of your business.

## What it costs you

A template that decides this much is opinionated. Before you adopt it, know
what it assumes:

- AWS, with Lambda, API Gateway, DynamoDB and, if used, SQS, EventBridge
  and S3. TypeScript on Node.
- JSON request and response bodies, and errors in one standard format.
- One DynamoDB table per API, with generic keys.
- The skeleton is not yours to edit per API. A change every API needs goes
  into the template once.

If those fit, you get an API whose promises are written down and checked.
The rest of the course is about what those promises are.

Next: [See it running](run-the-example.md).
