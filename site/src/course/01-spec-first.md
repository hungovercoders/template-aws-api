# 1. The spec is the requirement

> After this lesson you can explain what "spec first" means, name the two
> halves of a spec, and say why every change, even a bug fix, starts there.

## The problem

In most projects the requirement lives in a ticket, a conversation and
somebody's memory. The code is the only precise statement of what the system
does, so when the two disagree nobody can say which is wrong. An AI agent
makes this worse: given a vague prompt it will write something plausible, and
you have nothing exact to hold it to.

## The practice

Write down what the system must do **before** it is built, in a form that is
precise enough to be checked by a machine and plain enough to be agreed by a
person. Then build until the checks pass, and change the written requirement
first whenever the requirement changes.

A spec for an API has two halves, and you need both:

| Half | It says | In the template |
| --- | --- | --- |
| **Behaviour** | What the API does, case by case | Scenarios in `specs/features/` |
| **Contract** | The exact shape of everything that crosses its edge | Contracts in `specs/contracts/` |

A contract alone cannot say that a beer's name must be unique. Scenarios
alone cannot say that `abv` is a number between 0 and 20. Together they are
the whole requirement.

## How the template does it

Everything in `specs/` is the requirement, and nothing else is:

```text
specs/
  contracts/   openapi.v0.yaml, and asyncapi and datacontract files if needed
  features/    *.feature: the scenarios
  slos/        how well it must serve (lesson 11)
```

Three rules make this real, not a slogan.

**The spec is run.** `task ci` runs every scenario against the built API and
checks every response against the contract. The files that told the builder
what to build are the same files that judge the result, so "done" has one
answer ([lesson 9](09-gates.md)).

**The spec is read-only while implementing.** The instructions every coding
agent reads (`AGENTS.md`) say that `specs/` is not to be edited unless the
person asked for a spec change. An agent that cannot make a scenario pass may
not quietly rewrite the scenario.

**Every change starts in the spec.** The route is the same for a feature, a
changed rule, a removal and a bug fix:

1. Change the spec: the scenarios and the contract together.
2. `task ci` is now red, and says exactly where.
3. Catch the implementation up until it is green.

A bug gets no special path. A bug is a scenario that is missing or wrong, so
you write the scenario that fails first, then fix the code. The fix can never
silently regress, because the scenario stays.

## The owner decides, the tools ask

Writing a spec is not typing. It is deciding. The template's `write-spec`
skill is built around that: it asks what the API is for, who uses it and what
the rules are, proposes the conventional parts, and writes only what you have
confirmed. It writes the scenarios first, then a contract that carries
exactly that behaviour, and has you try the result on a mock before you
approve it. Then it stops. Building is a separate step.

The same holds for the things only an owner knows: how long data is kept,
what the service may cost, which team is responsible. The tools ask. They
never guess.

## Try it

In the example, read the requirement before any code:

```sh
ls specs/features specs/contracts
task spec:check     # is the spec complete enough to build from?
```

`spec:check` fails if an operation in the contract has no scenario, or a
scenario names an operation that does not exist. Open
`specs/features/catalogue.feature`, change one tag to an operation the
contract does not have, say `@operation:create_beer_v9`, and run it again to
see the failure. Put the tag back.

## Why it is worth it

- **One source of truth.** When code and spec disagree, the code is wrong.
- **Agreement before cost.** A misunderstanding found in a scenario costs a
  sentence. Found in production, it costs a release.
- **A safe target for an agent.** "Make `task ci` green without touching
  `specs/`" is a task with a clear end and no room to cheat.

The cost is discipline: you may not "just fix it in the code". The template
makes that the easy path by making the spec the only thing you have to write.

## Check yourself

<details>
<summary>Why are scenarios alone not enough of a spec?</summary>

They describe cases, not every shape. A scenario shows one beer being added.
The contract says what every request and response must look like, including
limits and formats no scenario happens to mention.
</details>

<details>
<summary>A customer reports that renaming a beer loses its ratings. What is
the first change you make?</summary>

A scenario that renames a rated beer and expects the ratings to remain. It
fails. Then you fix the code until it passes.
</details>

<details>
<summary>Why may an agent not edit <code>specs/</code> while implementing?</summary>

Because the spec is the test. An implementer who can change the test can make
anything pass.
</details>

Next: [Behaviour in plain language](02-behaviour.md).
