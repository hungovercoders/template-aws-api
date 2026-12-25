# 9. Gates and the definition of done

> After this lesson you can say what a gate is, why each one fails for a
> single reason, and why the rule "never weaken a gate" matters most when an
> AI agent is doing the work.

## The problem

"Done" is usually an opinion. The author thinks it is done, the reviewer
skims it, and the gaps are found later. Standards live in a wiki that nobody
reads under deadline. With an AI agent the problem sharpens: an agent will
tell you, with confidence, that the work is complete. You need something
other than its word.

## The practice

Turn every standard you care about into a **gate**: an automated check that
passes or fails. Then define done as "every gate passes", and nothing else.

A good gate has three properties:

1. **It fails for one reason**, and says what the reason is and how to fix
   it. A failure is an instruction, not a puzzle.
2. **It is deterministic.** The same input gives the same result, on a
   laptop and in CI.
3. **It cannot be argued with.** It checks a fact, not a feeling.

If a rule cannot be made a gate, it is advice. Advice is useful, but do not
mistake it for a guarantee.

## How the template does it

### One command is the definition of done

```sh
task ci
```

It runs every gate, in order, and stops at the first failure. A pull request
runs the same gates. There is no second definition of done hiding in someone's
head.

### What the gates hold

You have met most of these in earlier lessons. Together they cover the whole
route from requirement to running system:

| Question | Gates |
| --- | --- |
| Is the spec complete and consistent? | `spec:check`, `spec:lint`, `slo:check` |
| Does a change respect its version? | `spec:compat`, and the same for events and data |
| Is everything generated up to date? | `http:check`, `readme:check` |
| Is every operation implemented? | `test:unit`, `typecheck` |
| Does it behave as specified? | `features`, `responses:check`, `consume:check`, `publish:check` |
| Does it survive what nobody specified? | `contract:fuzz` |
| Does the data keep its contract? | `data:test` |
| Is nothing left over? | `steps:check` |
| Is the infrastructure valid and owned? | `infra:validate`, `tags:check` |
| Is every dependency an exact, locked version? | `pins:check` |
| Is the skeleton untouched? | `skeleton:check` |
| Are the documents short and their links live? | `docs:check` |

The last row is worth a second look. Even documentation is gated: each guide
has a line budget and must say who it is for. A document that grows without
limit stops being read, so the limit is enforced.

### Fast gates first

A full run takes about ten minutes. You do not want to wait that long to
learn of a typo. So the gates that need nothing started, the **fast gates**,
run on their own in seconds:

```sh
task check          # the fast gates for the stage this repository is at
task hooks:install  # run them before every push
```

A repository moves through three **stages**, and `task check` runs the fast
gates of the stage it has reached:

| Stage | The repository is | `task check` adds |
| --- | --- | --- |
| `template` | Fresh from the template | Skeleton, pins, docs, skills |
| `spec` | Specified, not yet built | The spec gates |
| `implemented` | Built | Unit tests, typecheck, unused steps |

So `task check` is green at every stage, while `task ci` is honestly red
until the API is implemented. Red is not a fault there. It is the list of
work left.

### The skeleton lock

The skeleton is the same for every API, and implementing a spec should never
need to change it. `task skeleton:check` compares every skeleton file with a
recorded fingerprint, `skeleton.lock`, and fails on any difference.

If the skeleton really must change, that is done deliberately, with
`task skeleton:lock`. The changed lock file appears in the diff, so a
reviewer sees at a glance that the skeleton moved, and asks why. An accident
is caught, and a decision is visible.

### Generate before you write

Anything a command can derive from the spec is produced by that command and
never typed by hand: the types, the route table, the operation stubs, the
`.http` requests, the README's API section. Generated things are identical
every time, cost nothing to review, and cannot drift, because a gate fails
when a committed one is out of date and names the task that makes it again.

### Never weaken a gate

This is the rule the others depend on. When a gate fails there are two ways
to make it pass: fix the work, or loosen the gate. The instructions every
agent reads forbid the second, in terms: never weaken a gate, in the task
file, the test configuration, the lint rules or CI, to get green.

It has to be said because it is the path of least resistance. Skipping a
failing test, raising a budget, adding an exception: each makes the build
green and the system worse. A gate that bends on demand guarantees nothing.

## Try it

In the example:

```sh
task check      # seconds
```

Now trip three gates, one at a time, and read each message. Undo each with
`git checkout .` before the next.

1. Add a blank line to `src/lib/router.ts`, then `task skeleton:check`.
2. Delete `src/operations/get_beer_v0.ts`, then `task test:unit`.
3. Change a `summary` in `specs/contracts/openapi.v0.yaml`, then
   `task http:check`.

Notice that each message tells you what is wrong and what to run. That is
the standard to hold your own checks to.

## Why it is worth it

- **Done is a fact.** Anyone can check it, and get the same answer.
- **Review is about judgement**, because the mechanical points were settled
  by a machine before a person looked.
- **Standards survive deadlines**, because skipping one takes a deliberate,
  visible act.
- **An agent can be left to work**, because it has an objective signal to
  work towards and may not move it.

The cost: gates take effort to write, and a bad gate, one that is flaky or
vague, is worse than none because people learn to ignore it. Hence the three
properties at the top.

## Check yourself

<details>
<summary>Why should a gate fail for only one reason?</summary>

So its failure says what to fix. A check that can fail for many reasons
makes every failure an investigation.
</details>

<details>
<summary>The skeleton check fails on your pull request. What are the two
honest responses?</summary>

Undo the change, if it was an accident. Or, if every API needs the change,
make it deliberately and re-lock, so the reviewer sees it.
</details>

<details>
<summary>A gate is failing and the deadline is today. Why not relax it "just
this once"?</summary>

Because a gate that yields under pressure provides no guarantee when it
matters, which is under pressure. Fix the work, or change the requirement in
the open.
</details>

Next: [Deploying it safely](10-deploying.md).
