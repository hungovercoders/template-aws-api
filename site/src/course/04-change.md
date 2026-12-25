# 4. Changing a contract without breaking anyone

> After this lesson you can tell a breaking change from an additive one, say
> what each needs, and explain how two versions of an API are served at once.

## The problem

A published API has consumers you cannot see or redeploy. The day you rename
a field, some of them break. Most breaking changes are not decisions. They
are accidents: a tidy-up, a tightened limit, a field nobody thought anyone
used. You find out from the consumer.

## The practice

Three ideas, used together:

1. **Classify every change** by what it does to an existing consumer.
2. **Say so in the version**, using [semantic versioning](https://semver.org).
3. **Never break in place.** A breaking change is a new version served
   beside the old one, until the old one's consumers have moved.

| The change | Examples | What it needs |
| --- | --- | --- |
| **Breaking**: an existing consumer can fail | Removing or renaming an operation, property or enum value. A new required request property. A tighter limit | A new **major** |
| **Additive**: existing consumers are unaffected | A new operation. A new optional request property. A new response property | A new **minor** |
| **Clarifying**: the API behaves the same | Descriptions, examples | A new **patch** |

## How the template does it

### A file per major

Each contract is one file per live major version: `openapi.v1.yaml`,
`openapi.v2.yaml`. The file's `info.version` is a semantic version of that
major. Whatever two majors would share a name in carries the major:

| In `openapi.v2.yaml` | Is |
| --- | --- |
| `info.version` | `2.x.x` |
| Every path | under `/v2` |
| Every `operationId` | ending `_v2`, so its code is `src/operations/create_beer_v2.ts` |

One stack serves every live major at once, over the same data. Consumers of
`v1` keep working the day `v2` ships, and move when they are ready.

### A gate that compares with what is published

`task spec:compat` compares each major with the last published version of
itself: on a branch, the default branch. It lists every change, grouped by
whether it breaks consumers, and then holds the version to it:

- A **breaking** change to a published major is refused. It belongs in the
  next major's file.
- An **additive** change needs a new minor.
- Any edit needs at least a new patch.

So a breaking change cannot be merged by accident. It can only be made on
purpose, as a new file that a reviewer cannot miss.

### Behaviour can break too

A rule can change while the contract's shape stays the same: the same field,
a different answer. No comparison of two contracts can see that. So the gate
also lists every **existing scenario that was changed or removed**, and
demands at least a new minor for them. It says plainly that if a consumer can
observe the difference, the change is breaking and belongs in a new major.
That judgement is a person's. The gate makes sure it is made in the open.

### Retiring a version

Removing a major takes two published steps:

1. Mark every operation in its file `deprecated: true`, and publish that.
2. Once the logs show nobody calls it, delete the file.

`spec:compat` refuses to delete a major that was not first published as
deprecated. And you can see who still calls it: every response carries an
`api-version` header, and every request log line records the version that
served it.

### The same for events and data

Messages, events and the data kept from them are versioned the same way
([lessons 5](05-messages.md) to [7](07-data.md)). An event that changes in a
way a subscriber would notice becomes a new event type ending `.v2`,
published beside `.v1` for as long as subscribers need.

## Prefer not to break

The cheapest breaking change is the one you avoid. Add the new thing beside
the old, mark the old `deprecated`, and let consumers move. A new major is
for when that is not possible.

## Try it

In the example, make an accidental breaking change:

```sh
# in specs/contracts/openapi.v0.yaml, lower NewBeer.abv's maximum from 20 to 15
task spec:compat
```

The gate lists the change as breaking and fails. Now undo it, and instead add
a new optional property to `NewBeer`. Run it again: the gate reports an
additive change and asks for a new minor in `info.version`. Undo that too.

> While an API's version is `0.x`, it is still being shaped. There a breaking
> change needs a new minor, not a new file. The example is at `0.x`.

## Why it is worth it

- **Consumers can trust the version number.** A minor never breaks them.
- **Breaking is a decision with a visible cost**, not something that slips
  through review.
- **You can evolve freely** inside those rules, because the gate tells you
  the moment you leave them.

The cost is carrying two majors for a while: two files, two sets of
operations. That is the true price of a breaking change, and the template
makes you pay it up front instead of passing it to your consumers.

## Check yourself

<details>
<summary>Is adding a new value to an enum in a <em>response</em>
breaking?</summary>

It can be: a consumer that handles a fixed list of values may fail on one it
has not seen. This is why the gate reports changes and a person reads them.
Removing a value a consumer may *send* is always breaking.
</details>

<details>
<summary>The discount rule changes from 10% to 5%. The contract is
identical. What does the gate do?</summary>

It lists the changed scenario under "Existing behaviour changed" and asks for
at least a new minor. Consumers can observe the difference, so the honest
answer is a new major.
</details>

Next: [Messages in](05-messages.md).
