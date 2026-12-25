# 5. Messages in

> After this lesson you can explain why a queue consumer must expect
> duplicates and failures, and name the four things the template does about
> them so your code does not have to.

## The problem

Not all work arrives as a request someone is waiting on. Another service may
hand you work to do when you can: a rating submitted in a taproom's app, an
order placed elsewhere. A queue decouples the two sides, so the sender does
not fail when you are down. But a queue changes the rules:

- A message can be delivered **more than once**.
- A message can be **malformed**, and there is nobody to return a `400` to.
- A message can **fail for a while**, or **fail forever**.

Code that treats a message like an HTTP request gets all three wrong.

## The practice

- **A contract for messages**, as for HTTP. The standard is
  [AsyncAPI](https://www.asyncapi.com).
- **One envelope for every message.** [CloudEvents](https://cloudevents.io)
  gives each an `id`, a `type`, a `source` and a `time`, so any service can
  route and de-duplicate any message without knowing its payload.
- **Idempotent consumers.** Handling the same message twice must have the
  effect of handling it once.
- **Retries, then a dead-letter queue.** A failing message is offered again a
  few times, then set aside where a person can look at it, so one bad message
  never blocks the rest.

## How the template does it

The stack has an SQS queue, a dead-letter queue and a consumer Lambda. A
message the API accepts is a `receive` operation in
`specs/contracts/asyncapi.v<N>.yaml`, and one function in `src/consumers/`.
Here is the example's, complete:

```ts
export async function receive_beer_rating_v1({ event }: MessageContext<BeerRatingSubmitted>): Promise<void> {
  try {
    await addRating(event.data.beer_id, event.data.score, new Date().toISOString());
  } catch (error) {
    // No later delivery will find the beer either.
    if (error instanceof BeerNotFound) throw new Rejected("there is no such beer");
    throw error;
  }
}
```

That is all the code a message needs. The skeleton does the rest:

| Concern | What the skeleton does |
| --- | --- |
| **Is it valid?** | Reads each message as a CloudEvent the contract says the API accepts. One that is not is put on the dead-letter queue, with the reason |
| **Has it been seen?** | Records each message it has handled, by `id`. A second delivery takes effect once |
| **Did it fail for now?** | Tells the queue which messages of a batch to offer again, so the ones that worked are not repeated |
| **Will it never work?** | Throw `Rejected` and it goes to the dead-letter queue at once, with the reason, instead of being retried until the queue gives up |

The retry settings are the stack's, not the code's: how long a batch may
take, how long before an unfinished message is offered again, and how many
times before it is given up on (three, by default).

### The behaviour is specified like any other

The scenarios for messages read the same as those for HTTP, and carry the
same kind of tag:

```gherkin
@operation:receive_beer_rating_v1
Scenario: A rating delivered twice counts once
  When the taproom sends the same rating of 5 for "Morning After" twice
  And the taproom sends a rating of 3 for "Morning After"
  Then "Morning After" comes to have 2 ratings averaging 4
```

The duplicate is in the spec. It is not an afterthought someone remembers in
an incident. A gate, `consume:check`, fails if the contract accepts a message
that no scenario ever delivered.

### Contracts both sides can build against

`messages/` holds an example of every message, generated from the contract
and checked against it. A team that will send you messages can build against
those files before your API exists, exactly as an HTTP consumer builds
against the mock.

## Try it

With `task dev` running:

```sh
task queue:send -- beer_rating_submitted_v1   # the example in messages/
task queue:peek                               # what is waiting, and what was set aside
```

The example message names a beer that is not in your catalogue. Nothing
retries: the consumer rejected it, and `task queue:peek` shows it on the
dead-letter queue. To see one accepted, copy
`messages/beer_rating_submitted_v1.json`, put in the `beer_id` of a beer you
added with `task http`, send your copy the same way, and fetch the beer to
see its rating.

Then read `specs/features/rating-messages.feature`. Every case you just
tried by hand is a scenario there, run on every build.

## Why it is worth it

- **Duplicates are harmless**, which is the only safe assumption with a
  queue.
- **One poison message cannot stall the queue.** It is set aside, with a
  reason, and an alarm tells someone ([lesson 11](11-operating.md)).
- **The business code stays one small function**, because nothing in it is
  about queues.

The cost is that the sender gets no immediate answer. If the caller must know
the result now, that is an HTTP operation, not a message.

## Check yourself

<details>
<summary>Why can a queue deliver the same message twice?</summary>

A standard queue promises at-least-once delivery. If the consumer finishes
but the queue does not learn of it in time, the message is offered again. The
sender may also send it twice.
</details>

<details>
<summary>What is the difference between throwing an ordinary error and
throwing <code>Rejected</code>?</summary>

An ordinary error means "try again later": the message is offered again, up
to the limit. `Rejected` means "this can never be accepted": it goes straight
to the dead-letter queue with the reason.
</details>

<details>
<summary>A message arrives that does not match the contract. Does your
function run?</summary>

No. The skeleton validates it first and puts it aside as not matching the
contract.
</details>

Next: [Events out](06-events.md).
