# 7. Events as data

> After this lesson you can say why data handed to analysts needs a contract
> of its own, what that contract promises, and how the promise is tested.

## The problem

Events are useful long after they are sent. Analysts want to know how many
beers were rated last month, and a data team wants to load them into a
warehouse. The usual way is that someone points a pipeline at your events
and starts depending on their shape. Now a change that is safe for your
subscribers breaks a dashboard you did not know existed. Nobody agreed how
long the data is kept, how fresh it is, or which fields are personal.

## The practice

Treat the data as a **product with a contract**, the same as the API. A
**data contract** says:

- **what** the data is, and its exact schema,
- **who** owns it,
- **how sensitive** each field is,
- **where** it is and in what format,
- **how long** it is kept, and
- **how soon** after something happens it can be read.

Then test the data against the contract, as you test the API against its
contract.

## How the template does it

The contract is `specs/contracts/datacontract.v<N>.yaml`, in the
[Open Data Contract Standard](https://bitol-io.github.io/open-data-contract-standard/)
(ODCS). This part of the template is optional: with no data contract, nothing
is kept and none of this is created.

```yaml
description:
  purpose: What happened to every beer in the catalogue, kept for analysis after the event was sent.
  usage: One row per event. An event can be stored more than once; tell a repeat by its id.
team:
  name: catalogue
slaProperties:
  - { property: retention, value: 2, unit: y }
  - { property: latency, value: 15, unit: m }
```

### Two copies, for two uses

```text
event bus --> Firehose --> S3: raw JSON, one line per event     the audit copy
                                 |
                                 | daily, a little after midnight UTC
                                 v
                           S3: Parquet, one file per event type and day     the copy to query
```

| Copy | What it is | Good for |
| --- | --- | --- |
| **Raw JSON** | Every event exactly as published, as it arrived | Audit, replay, today's events |
| **Parquet** | Each day's events, typed by the contract, each event once | Analysis: fast, columnar, de-duplicated |

Events are delivered at least once ([lesson 6](06-events.md)), so the raw
copy may hold repeats. The daily compaction removes them, by `id`. Compacting
a day again gives the same file, so a re-run is harmless, and a late event is
picked up by the next run. A record that cannot be placed is kept under
`errors/`. Nothing is dropped.

### The contract drives the infrastructure

What the owner writes in the contract is what gets built:

| In the contract | Becomes |
| --- | --- |
| The server's location | The bucket and prefix Terraform creates |
| Retention | The lifecycle rule that deletes old data |
| Latency | The threshold of the alarm that fires when data is late |
| Each property's type | The column types of the Parquet |
| Quality rules | Tests run against the data that landed |

There is no second place to set retention where it could disagree.

### Generated where it can be, owned where it cannot

The schema of the data is already decided by the events contract.
`task data:generate` writes it into the data contract and keeps it in step.
What remains is what only an owner can say: the purpose, the team, how
sensitive each field is, how long it is kept. A gate requires a
classification on every property, so "is this personal data?" is answered
when the field is added, not after a leak.

### Tested where it lands

`task data:test` checks the data in the bucket against the contract: types,
required fields, limits and quality rules. It runs after the scenarios, on
what they published, and every event in the contract must have landed. So the
claim "this data matches its contract" is proven on every build, with real
files in real S3 storage. It is not assumed.

Changes are held to the same version rules as every other contract
([lesson 4](04-change.md)): a breaking change is a new major, whose data
lands beside the old.

## Try it

With `task dev` running, and a few beers added and rated:

```sh
task data:compact                                  # run the daily compaction now
task data:query -- "select * from beer_created_v1"
task data:query                                    # or open a SQL shell
```

Each event has a view named after it. `beer_created_v1` reads the Parquet,
and `beer_created_v1_raw` reads the raw JSON. Compare the two after sending
the same message twice in [lesson 5](05-messages.md)'s exercise.

Then open `specs/contracts/datacontract.v0.yaml` and find `classification`.
Every property has one.

## Why it is worth it

- **Analysts get a stable, documented product**, not a side effect.
- **Retention and sensitivity are decisions on record**, made by the owner
  and enforced by the infrastructure.
- **The API can change safely**, because its data consumers are covered by
  the same compatibility rules as everyone else.

The cost is one more contract to keep. Most of it is generated, and the part
that is not is exactly the part someone should be made to decide.

## Check yourself

<details>
<summary>Why keep the raw JSON once the Parquet exists?</summary>

It is the audit copy: every event exactly as published, including any the
typed copy could not hold. It is also where today's events are, before the
next compaction.
</details>

<details>
<summary>The owner changes retention from two years to one. What else must
be changed?</summary>

Nothing. The lifecycle rule is derived from the contract.
</details>

<details>
<summary>Why does a gate require a classification on every property?</summary>

So sensitivity is decided when a field is added, by the person adding it,
and recorded where every reader of the data will see it.
</details>

Next: [Tests that mean something](08-testing.md).
