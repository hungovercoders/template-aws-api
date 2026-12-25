# 2. Behaviour in plain language

> After this lesson you can write a scenario a non-developer can check, tie
> it to an operation, and name the checks that stop scenarios and contract
> drifting apart.

## The problem

Tests written in code are precise but only developers can read them. Rules
written in prose can be read by anyone but cannot be run. So the people who
know the rules cannot check the tests, and the tests are never quite the
rules.

## The practice

**Behaviour-driven development** (BDD) writes each rule as an example in
ordinary sentences, in a format a tool can run. The format is Gherkin:
*Given* a starting point, *When* something happens, *Then* this is the
result.

```gherkin
@operation:create_beer_v0
Scenario: Adding a beer to the catalogue
  When staff add the beer "Morning After", an ipa at 5.6% abv
  Then the beer is added
  And the response says where to fetch the new beer
```

A product owner can read that and say "yes" or "no, it should also...". A
tool can run it. It is the same text.

## How the template does it

Scenarios live in `specs/features/*.feature`. Three things make them more
than documentation.

### Sentences describe the business, not the HTTP

Notice the scenario says *staff add the beer*, not *POST /v0/beers with this
JSON*. The sentence is the rule. How it is carried out belongs to the
**step definitions** in `steps/`, small functions that turn each sentence
into calls on the running API. So the scenario survives a change of path or
payload, and the people who own the rules can still read it.

### Every scenario names its operation

The tag `@operation:create_beer_v0` ties the scenario to an operation in the
contract. That one line is what lets the checks connect the two halves of
the spec:

| Check | It fails when |
| --- | --- |
| `spec:check` | An operation has no scenario, or a tag names an operation that does not exist |
| `responses:check` | The contract documents a response, say a `409`, that no scenario was ever answered with |
| `steps:check` | A step definition is left that no sentence uses any more |

`responses:check` is worth pausing on. If the contract promises a `409
Conflict`, some scenario must actually produce one. A contract may not
promise an outcome the behaviour never shows.

### They run against the real thing

`task features` runs every scenario with cucumber against the built Lambda,
on a stack made by the API's own Terraform ([lesson 8](08-testing.md)). The
run is strict: a sentence with no step definition fails. And every response
any scenario receives is checked against the contract, whether or not the
scenario looks at it.

## Good scenarios

The example's scenarios are worth reading for style. Some habits to copy:

- **One rule per scenario**, named for the rule: *A rating delivered twice
  counts once*.
- **Concrete values**: "Morning After", an ipa at 5.6% abv. Real examples
  find edge cases that abstractions hide.
- **The refusals too.** Most of a spec is what the API will not do: a name
  already taken, a score out of range, a caller who is not staff.
- **Tables for families of cases.** A `Scenario Outline` runs one scenario
  for each row:

```gherkin
Scenario Outline: A score that is not a whole number from 1 to 5 is put aside
  When the taproom sends a rating of <score> for "Morning After"
  Then the message is put aside as not matching the contract

  Examples:
    | score |
    | 0     |
    | 6     |
    | 3.5   |
```

- **Time is part of the setup.** A rule about dates needs a past. On the
  local test stack a scenario may say what the time is, so an operation with
  such a rule takes the time from its context (`now`), not from the clock.

## Try it

```sh
task features                       # every scenario, against the built Lambda
task scaffold                       # write a pending step for any new sentence
```

Add a scenario to `specs/features/catalogue.feature` with a sentence nobody
has written before, and run `task scaffold`. It writes a pending step for the
sentence and tells you where. Run `task features` and the scenario fails as
pending: the requirement exists, and is not yet met. Remove your scenario
and the step when you are done, and `task steps:check` confirms nothing is
left behind.

## Why it is worth it

- **The rules are reviewable by the people who own them.**
- **Coverage means something.** Not "lines executed" but "every operation and
  every documented outcome has an example".
- **Scenarios outlive rewrites**, because they say what, not how.

The cost is the step definitions, which are real code to maintain. The
template keeps that small: steps are generated as stubs, and the unused ones
are reported for deletion.

## Check yourself

<details>
<summary>Why does the scenario say "staff add the beer" and not "POST
/v0/beers"?</summary>

The sentence is the business rule and should stay true if the path or payload
changes. The HTTP detail is in the step definition, and in the contract.
</details>

<details>
<summary>The contract documents a 404 for an operation, and no scenario ever
receives one. Which check fails, and what are the two fixes?</summary>

`responses:check`. Add a scenario that shows the 404, or remove the response
from the contract.
</details>

Next: [The HTTP contract](03-http-contract.md).
