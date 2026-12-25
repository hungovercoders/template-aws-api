# 6. Events out

> After this lesson you can explain the dual-write problem, how a
> transactional outbox solves it, and what a subscriber to your events may
> and may not assume.

## The problem

When something happens in your service, other services want to know: a beer
was created, an order was paid. The obvious code is two steps: save the
change, then publish an event. That is a **dual write**, and it fails in two
ways:

- The save works and the publish fails. Subscribers never hear of a change
  that happened.
- The publish works and the save fails or is rolled back. Subscribers hear
  of a change that never happened.

Either way two systems now disagree, and nothing will ever correct it.
Swapping the order only swaps which failure you get.

## The practice

The **transactional outbox**. Do not send the event. Write it to your own
database, in the same transaction as the change it describes. Either both
are stored or neither is. A separate process then reads the stored events and
publishes them, retrying until each one is delivered.

This gives a strong guarantee: **an event is published if and only if the
change was made**. The price is that delivery is *at least once*, so
subscribers must expect repeats.

## How the template does it

```text
your write + outbox(event)   one DynamoDB transaction
          |
          v
   the table's stream  -->  forwarder Lambda  -->  EventBridge bus  -->  subscribers
```

An event the API publishes is a `send` operation in the AsyncAPI contract.
`task generate` writes a typed function for it. Publishing is then one line
inside the write:

```ts
const event = beer_created_v1({ beer_id, name, style, abv }, beer_id);
await dynamo.send(new TransactWriteCommand({ TransactItems: [yourWrite, outbox(event)] }));
```

Three things are worth noticing.

**You never call the event bus.** There is no "publish" function to call
from an operation, so the dual write cannot be written. The only way to
publish is `outbox(event)` in a transaction.

**The event is held to the contract before it is stored.** The generated
function builds a CloudEvent of exactly the type and shape the contract
declares. A payload the contract does not allow is a type error at build
time.

**The forwarder is the skeleton's.** It reads new outbox items from the
table's stream and puts them on the bus. If the bus refuses one, it is set
aside and an alarm fires, so an event is delayed, never lost in silence.

### Events are versioned, like everything else

An event's `type` names the organisation, the API, the thing, what happened
and its version:

```text
com.hungovercoders.beer_catalogue.beer.created.v1
```

It is in the past tense, because an event is a fact, not a request. A change
a subscriber would notice is a new type ending `.v2`, published beside `.v1`
for as long as subscribers need ([lesson 4](04-change.md)).

### What a subscriber is promised

Say this in the contract, because it shapes how subscribers must be written:

| Promise | So a subscriber |
| --- | --- |
| Published if and only if the change was made | Can trust that an event is a fact |
| Delivered **at least once** | Tells a repeat by the event's `id` |
| Events about one thing **may arrive out of order** | Orders by the event's `time` |

These are the honest promises of this design. An API that claims exactly-once
delivery in order is usually wrong, and its subscribers find out late.

### Specified and checked

Events are behaviour, so they have scenarios:

```gherkin
@operation:publish_beer_created_v1 @operation:create_beer_v0
Scenario: Adding a beer publishes that it was created
  When staff add the beer "Morning After", an ipa at 5.6% abv
  Then a "created" event is published for "Morning After"
  And the event says it is an ipa at 5.6% abv
```

The gate `publish:check` fails if the contract declares an event that no
scenario saw published. And every event published while the scenarios run is
checked against the contract, whether a scenario looked at it or not.

### One trace through it all

A request carries a trace id, in the W3C trace context format. The API keeps
it on every log line it writes and on every event it publishes, and a
consumer that receives the event carries it on. One id follows a piece of
work from the first request, through the event, into the next service.

## Try it

With `task dev` running, in a third terminal:

```sh
task events:tail     # follow the bus; each event is held to the contract
```

Add a beer with `task http` and watch `beer.created` arrive. Then try to add
a beer with the same name. The API answers `409`, and nothing appears on the
bus: no change, no event.

Now open `src/store/beers.ts` and find the `outbox(` calls. Each sits inside
the transaction that makes the change it announces.

## Why it is worth it

- **Subscribers can treat events as facts.** That is what makes it safe to
  build on them.
- **The failure modes are designed**, not discovered: delayed, repeated,
  reordered, and never lost or invented.
- **It costs the developer one line.**

The cost is a short delay between the change and the event, and the duty on
subscribers to handle repeats. Both are true of any reliable design; here
they are stated.

## Check yourself

<details>
<summary>Why does publishing first and saving second not fix the dual
write?</summary>

It only swaps the failure. Now a failed save leaves an event for a change
that never happened.
</details>

<details>
<summary>A subscriber receives <code>beer.updated</code> before
<code>beer.created</code> for the same beer. Is that a bug?</summary>

No. Events about one thing may arrive out of order. The subscriber orders by
each event's `time`.
</details>

<details>
<summary>Why is there no <code>publish()</code> function for operations to
call?</summary>

So that the only way to publish is inside the transaction that makes the
change. The unsafe way cannot be written.
</details>

Next: [Events as data](07-data.md).
