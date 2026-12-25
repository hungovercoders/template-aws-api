# 8. Tests that mean something

> After this lesson you can explain why the template tests the built Lambda
> on real infrastructure definitions, what each layer of testing is for, and
> how close to production the result is.

## The problem

Many test suites are green and prove little. The handler is called directly
with a hand-made event. The database is a mock that returns what the test
told it to. The infrastructure is never applied until deployment. Each test
passes, and then the first real request fails, because the route was never
wired, the IAM permission was missing, or the real service does not behave
as the mock assumed.

A mock tests your idea of a dependency. It cannot tell you your idea is
wrong.

## The practice

- **Test the artefact you ship**, through the door your callers use.
- **Test against real infrastructure definitions.** If Terraform creates the
  table in production, Terraform creates it in the test.
- **Mock nothing you own or deploy.** Prefer a faithful local copy of a
  service to a stub of it.
- **Use each kind of test for what it is good at**, and do not ask one kind
  to do another's job.

## How the template does it

### The stack under test is the real stack

Every test run builds this, from scratch, and throws it away:

1. The Lambda code is bundled into the same file that is deployed.
2. [AWS Emulator](https://docs.aws.amazon.com/emulator/latest/userguide/what-is-service.html),
   a local copy of AWS's service APIs, is started.
3. The API's own Terraform in `infra/` is applied to it: the table, the
   function, the API Gateway routes, the queue, the bus.
4. The tests call the API through its API Gateway URL, as a caller would.

So a scenario passing means the route exists, the function was packaged, the
wiring in Terraform works, and the logic is right. The same
Terraform, unchanged, is what deploys to AWS
([lesson 10](10-deploying.md)).

### Four kinds of test, four jobs

| Test | Runs against | Its job |
| --- | --- | --- |
| **Unit tests** (`task test:unit`) | Functions, in memory | Pure rules: a calculation, a cursor, a validation. Fast |
| **Scenarios** (`task features`) | The built Lambda, on the stack | The behaviour the spec describes, end to end |
| **Contract fuzzing** (`task contract:fuzz`) | The same stack | What nobody thought to specify |
| **Data test** (`task data:test`) | The files that landed in S3 | That the data keeps its contract |

`task acceptance` runs the last three together, each on a stack of its own
so nothing is shared between them.

### Every response is checked, always

While the scenarios run, **every** response is checked against the contract:
its status, its content type and its body. A scenario that only asserts "the
beer is added" still fails if the response has a field the contract does not
allow. The same is true of every event published during the run. The
contract is tested by everything, all the time.

### Fuzzing finds what you did not think of

Scenarios cover the cases you thought of. `task contract:fuzz` generates
requests *from the contract*, valid and invalid, including edge cases no
person would write, and sends them. It fails on any `5xx`, any status the
contract does not document, or any body that does not match its schema.

The seed is fixed, so a failure reproduces exactly. It is a regression you
can fix. It is not a flake to re-run.

### Time is controlled

Rules about time need a past and a future. On the local test stack a scenario
may state the current time, and the operation reads the time from its
context. This works only on that stack, so production always uses the real
clock.

### Honest about the gaps

An emulator is not AWS. The template does not pretend otherwise. The
[testing guide](https://github.com/hungovercoders/template-aws-api/blob/main/docs/testing.md)
has a table, layer by layer, of what is identical to production, what is
emulated, and what is not covered at all. Two examples: the emulator's JWT
authorizer checks a token's issuer and audience but not its signature, and
it does not enforce IAM as AWS does, so permissions are proven only by a
real deploy.

Each known gap has a test of its own (`task emulator:gaps`) that says "still
needed" or "the gap has closed" when the emulator's version moves. And the
emulator's version is pinned, so a new release that changes a result arrives
as a pull request, never as a surprise.

After a deploy, a **smoke test** (`task smoke`) runs the API's main flow
against the real AWS stack, holding each response and event to the contract.
That covers what an emulator cannot.

## Try it

```sh
task test:unit       # seconds: pure logic
task features        # the scenarios, on a real stack
task contract:fuzz   # generated requests, same stack
```

Now break something a mock would never catch. In `infra/main.tf`, find the
function's environment variables and misspell the one that carries the
table's name: `TABLE_NAME` becomes `TABLE_NAMES`. The unit tests still pass,
because the code is unchanged. Run `task features`: every scenario that
touches the table fails, on your machine, long before a deploy. Undo it with
`git checkout infra/`.

## Why it is worth it

- **Green means it works**, including the wiring between the parts.
- **Infrastructure mistakes are found locally**, in minutes, at no cost.
- **Refactoring is safe**, because the tests hold the behaviour and not the
  internals.

The cost is time. A full run takes about ten minutes, not ten seconds. The
template spends effort to pay that down: scenarios run in parallel parts,
each on its own stack, and CI skips a part whose inputs have not changed.
Unit tests remain for fast feedback on pure logic.

## Check yourself

<details>
<summary>Your handler unit test passes but the deployed API returns 500 on
the same input. Name two causes this lesson's approach would have
caught.</summary>

A route not wired to the function, an environment variable not set by
Terraform, a bundling problem, or a real service behaving differently from a
mock. A missing IAM permission is not one of them: the emulator does not
enforce IAM, which is why the smoke test runs after a deploy.
</details>

<details>
<summary>What does fuzzing add once every operation has scenarios?</summary>

Inputs nobody wrote a scenario for. It fails on any server error or any
response the contract does not document.
</details>

<details>
<summary>Why is the emulator's version pinned?</summary>

So every run tests against the same thing, and a release that changes a
result arrives as a reviewable pull request.
</details>

Next: [Gates and the definition of done](09-gates.md).
