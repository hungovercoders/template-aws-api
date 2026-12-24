# Runbook

> **For** whoever is on call for a deployed API. **When** an alarm has fired, or you are setting up where alarms go.

## Alerting

Every stack is deployed with the same alarms: the baseline in
`infra/alarms.tf`, and each component's beside what it watches.
Each alarm's description says what is wrong and ends on a link to its
section below, in the repository the stack was deployed from.

| Alarm | Fires when | Usually means |
| --- | --- | --- |
| `<name>-lambda-errors` | Any Lambda error in 5 minutes | An unhandled error, a timeout or out of memory |
| `<name>-lambda-throttles` | Any throttled invocation in 5 minutes | The concurrency limit was reached |
| `<name>-lambda-duration` | p99 duration above 80% of the timeout for 15 minutes | Timeouts are about to start |
| `<name>-api-5xx` | Any 5xx response in 5 minutes; with an availability SLO, more than 1 - its target of requests | The API failed, or API Gateway could not reach the Lambda |
| `<name>-api-latency` | p99 latency above 3 seconds for 15 minutes, or the latency SLO's percentile above its value | Callers are waiting |
| `<name>-latency-<operationId>` | That operation's latency SLO, on its route alone, for 15 minutes | Callers of that operation are waiting |
| `<name>-table-throttles` | Any throttled DynamoDB read or write in 5 minutes | The table is refusing work |
| Budget `<name>` | 80% of `monthly_budget_usd` spent, or 100% forecast for the month | The stack costs more than its owner said |
<!-- component:consume:start -->
| `<name>-queue-age` | The oldest message has waited longer than a message can take to be given up on, twice over | The consumer is failing, throttled or too slow |
| `<name>-dead-letters` | Any message on the dead-letter queue | A message could not be handled |
| `<name>-consumer-errors` | Any error of the consumer function in 5 minutes | An unhandled error, a timeout or out of memory |
| `<name>-consumer-throttles` | Any throttled invocation of the consumer in 5 minutes | The concurrency limit was reached |
<!-- component:consume:end -->
<!-- component:publish:start -->
| `<name>-outbox-age` | The oldest event waiting to be published is over a minute old | The forwarder is failing, throttled or behind |
| `<name>-unpublished` | Any event set aside as unpublishable | The bus refused an event, and subscribers have not had it |
| `<name>-forwarder-errors` | Any error of the forwarder function in 5 minutes | An unhandled error, a timeout or out of memory |
| `<name>-event-delivery-failed` | Any failed delivery from the bus to a target in 5 minutes | A rule's target is refusing events |
<!-- component:publish:end -->
<!-- component:data:start -->
| `<name>-data-v<N>-delivery`, `-freshness`, `-rule`; `<name>-data-compaction` | The events kept in S3 are failing to arrive, late, or not reaching the stream | See [Events as data](data.md#alarms) |
<!-- component:data:end -->

Each alarm notifies when it fires and again when it recovers. Routing:

```sh
task deploy NAME=my-api -- -var alarm_email=oncall@example.com        # email; the address must confirm
task deploy NAME=my-api -- -var alarm_topic_arn=arn:aws:sns:...        # your existing topic instead
```

With neither, the alarms still exist and notify the stack's own topic
(`alarm_topic_arn` in the outputs), which you can subscribe a chat or on-call
tool to. In the CI deploy job, set the repository variables `ALARM_EMAIL` or
`ALARM_TOPIC_ARN`.

Thresholds are strict on purpose: a new API should be quiet, and an alarm you
learn to ignore is worse than none. The unexpected error behind a
`lambda-errors` or `api-5xx` alarm is in the logs with its `request_id`.
Alarms on business outcomes - orders failing, sign-ups dropping - are yours
to add; these cover the platform.

## When an alarm fires

Find the alarm's name in the notification and go to its entry. Every entry
starts from the same place: the Lambda's log group, `/aws/lambda/<name>`, in
CloudWatch Logs Insights. Each line is an OpenTelemetry log record: `SeverityText`, `Body`,
`TraceId`, and its `Attributes` - for a request, `request_id`, `operation_id`, `status`,
`duration_ms` and `api_version`. An unexpected error is an `ERROR` line with the same
`request_id`, and `TraceId` finds everything the request caused, events and messages included.

```
fields @timestamp, Attributes.operation_id, Attributes.status, Attributes.duration_ms, Attributes.request_id, TraceId
| filter SeverityText = "ERROR" or Attributes.status >= 500
| sort @timestamp desc
```

An alarm notifies again when it recovers. If it fired once and recovered on
its own, read the entry anyway: the cause is still in the logs.

### lambda-errors

**Means** an invocation failed outright: an unhandled error, a timeout, or
out of memory. Callers got a 5xx.

1. Run the query above. An `unhandled error` line names the operation and
   carries the stack.
2. No error line but `Task timed out` or `Runtime exited` in the raw log:
   the Lambda hit its timeout or memory limit - see `lambda-duration`.
3. Started right after a deploy: redeploy the previous commit, then debug.

**Usually** a bug on an input no scenario covers. Reproduce it with a
feature scenario first, then fix.

### lambda-throttles

**Means** requests were refused because the Lambda reached its concurrency
limit. Callers got 429 or 5xx.

1. Check whether traffic rose (API Gateway `Count`) or each request got
   slower (`lambda-duration`), since slow requests hold concurrency longer.
2. Check the account's concurrent-execution limit, and what else uses it.

**Usually** a traffic spike or a slow dependency. Raise the account limit or
give the function reserved concurrency in `infra/main.tf`.

### lambda-duration

**Means** the slowest 1% of invocations are within 20% of the timeout.
Timeouts - and `lambda-errors` - are next.

1. Find the slow operations: `stats pct(duration_ms, 99) by operation_id`.
2. Check `table-throttles`: DynamoDB retries look like slowness first.
3. Check for a listing that reads more than a page, or a retry loop.

**Usually** a query that grew with the data, or throttling. Fix the query;
raise `timeout` or `memory_size` in `infra/main.tf` only once you know why.

### api-5xx

**Means** callers received a 5xx from the API.

1. If `lambda-errors` also fired, start there - it is the same incident.
2. If not, API Gateway could not use the Lambda: check the function exists,
   its permission for API Gateway, and whether a deploy is in progress.
3. Find which operations: `filter status >= 500 | stats count() by operation_id`.

**Usually** the same bug as `lambda-errors`. On its own, a broken or
half-finished deploy.

### api-latency

**Means** the slowest 1% of requests took over 3 seconds for 15 minutes, or
broke a latency SLO in `specs/slos` (its description names which; a
`latency-<operationId>` alarm is one operation's). Nothing is failing yet.

1. Compare with the Lambda's `Duration`. Close together: the time is in your
   code - see `lambda-duration`. Far apart: cold starts or API Gateway.
2. Cold starts show as `Init Duration` in the raw log, after quiet periods.

**Usually** the same cause as `lambda-duration`. If it is cold starts,
raising `memory_size` shortens them.

### table-throttles

**Means** DynamoDB refused reads or writes on the table. The SDK retries, so
callers see slowness before errors.

1. The table is on-demand, so this is a sudden surge or a hot key: many
   requests for one partition.
2. Look for an operation that reads or writes one item far more than the
   others, or a listing that pulls a whole partition.

**Usually** a hot partition: one item everything touches, or a list that
grew. Spread the key or page the read. A brief burst after a long quiet
spell is DynamoDB scaling up and clears on its own.

### budget

**Means** AWS Budgets has counted 80% of the month's `monthly_budget_usd`
(`infra/budget.auto.tfvars.json`) against the `service` tag, or forecasts 100%.
Cost Explorer, filtered on that tag and grouped by service, shows which part. A
surge of calls is `api-5xx` and `lambda-throttles`' cause too; a rate limit in the
contract (`x-rate-limit`) bounds it. A new normal is a new budget: the owner's to say.

### restore-the-table

The table keeps point-in-time recovery: any second of the last 35 days. Restore
it to a new table (`aws dynamodb restore-table-to-point-in-time`), check it, and
copy back what was lost; a deploy never restores over the live table.

AWS refuses to delete the table (`table_deletion_protection`), so a deploy that
would replace it fails instead. To remove it on purpose, turn that off first:
`task deploy NAME=<name> -- -var table_deletion_protection=false`.

<!-- component:consume:start -->
## Messages

The consumer's log group is `/aws/lambda/<name>-consumer`. Every message is
one JSON line, `message`, with `message_id`, `event_id`, `event_type`,
`operation_id`, `receive_count` and its `outcome`, in its `Attributes`, with its `TraceId`: `handled`,
`duplicate`, `busy`, `failed` or `dead_lettered` (with the `reason`).

```
fields @timestamp, Attributes.outcome, Attributes.operation_id, Attributes.event_type, Attributes.event_id, Attributes.reason, TraceId
| filter Body = "message" and Attributes.outcome not in ["handled", "duplicate"]
| sort @timestamp desc
```

### dead-letters

**Means** a message is on the dead-letter queue, where it stays for 14 days.
Nothing is lost yet, and nothing else is held up.

1. `ENV=aws task dlq:peek` shows each message and its `reason`.
2. A reason about the contract: the sender sent something the contract does
   not describe. That is the sender's to fix; tell them, with the message.
3. A reason from a consumer (`Rejected`): the message named something that
   does not exist here. Decide with the sender whether it matters.
4. No reason: the message failed every time it was offered. Find its
   `event_id` in the query above; the `failed` lines carry the error. A
   message that was redriven keeps the reason from its earlier visit.
5. Once the cause is fixed, `ENV=aws task dlq:redrive` sends them round again.

**Usually** a sender and this API disagreeing about the contract. Compare
the message with `specs/contracts/asyncapi.v<N>.yaml` and with `messages/`.

### queue-age

**Means** messages are waiting much longer than it takes to handle one.

1. `ENV=aws task queue:peek`: how many are waiting, how many being handled.
   It shows counts only: reading a message would use up one of its tries.
2. Check `consumer-errors` and `consumer-throttles`; either explains it.
3. Neither: the consumer is slower than messages arrive. Its duration is in
   the `handled` lines.

**Usually** a consumer that fails on every message, so each waits out its
retries. Fix the failure; the queue then drains on its own.

### consumer-errors

**Means** the consumer function failed outright: an unhandled error, a
timeout or out of memory. The messages it held are offered again.

1. Run the query above for `failed` lines, then look for `Task timed out`
   or `Runtime exited` in the raw log.
2. Started right after a deploy: redeploy the previous commit, then debug.

**Usually** a bug on a message no scenario covers. Write the scenario first.

### consumer-throttles

**Means** the consumer was refused concurrency. Messages wait; none is lost.
See `lambda-throttles`: the cause and the remedy are the same.
<!-- component:consume:end -->

<!-- component:publish:start -->
## Events

An operation writes each event to the table with the change it is about. The
forwarder (`/aws/lambda/<name>-forwarder`) puts it on the bus and logs one
line, `event`, in the event's own `TraceId`, with `event_id`, `event_type` and `outcome`:
`published`, `retrying` or `set_aside` (with the `reason`). `ENV=aws task
events:tail` follows what is on the bus; its archive can replay a period.

### unpublished

**Means** the bus will never take an event as it is, and it was set aside
for 14 days. The change it describes happened; subscribers do not know.

1. `ENV=aws task events:unpublished` shows each event and its `reason`.
2. Fix what the reason names - usually an event larger than the bus takes
   (256 KB), which is a change to the event.
3. `ENV=aws task events:retry` publishes them; each leaves once it is on the
   bus. Subscribers get them late and out of order, which they are promised.

### outbox-age

**Means** events are written but not reaching the bus. None is lost: they
wait in the table, in order, and nothing behind the first is published.

1. `ENV=aws task outbox:list` shows what is waiting.
2. The forwarder's `retrying` lines carry the error: the bus throttling or
   down, or the forwarder's permission to it. `forwarder-errors` and
   `lambda-throttles` explain the rest. Right after a deploy: redeploy the
   previous commit.
3. Fixed within a day: the backlog publishes on its own. Later than that,
   the table's stream has let go of them: `ENV=aws task events:retry`
   publishes what has waited in the outbox for over five minutes.

### forwarder-errors

**Means** the forwarder failed outright. Its batch is offered again, so an
event may be published twice; subscribers are promised that.

### event-delivery-failed

**Means** the bus could not deliver to a rule's target - this stack's only
target is the event log. A subscriber's own rule is theirs to watch.
<!-- component:publish:end -->
