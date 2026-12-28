---
name: api-standard
description: Hold any HTTP API, on any platform, to the hungovercoders API standard - a catalogue of numbered requirements (contract, behaviour, requests and errors, security, operations, and optional events), each with the evidence that proves it - and make an API template prove it conforms with a conformance.json, a checker in task ci and a black-box suite apic runs against the running API. Use when the user asks whether an API or template meets the standard, wants a conformance review or gap list, is building a new API template (Supabase, say) or porting one to another platform, asks what every API must implement regardless of implementation, or mentions conformance.json, a waiver or task standard:check.
---

# The API standard

The standard says **what** every API must do and never **how** a platform
does it. Each requirement has an id (`API-ERR-001`), a level (MUST or
SHOULD), a group (core for every API; asyncapi, consume, publish and data
for APIs with those components) and the kind of evidence that proves it:
a contract lint rule, a Gherkin scenario, a black-box request, or a named
gate. An API conforms when every requirement in its groups is proven by
a task its `task ci` runs, or waived with a reason a reviewer can judge.

What ships with this skill:

| File | What it is |
|---|---|
| `assets/api.json` | the catalogue, the single source of the requirements |
| `references/catalogue.md` | the same requirements as tables; read it when you need the list or an id's wording |
| `assets/rules/house.yaml` | the Spectral ruleset that is the lint evidence; each rule names its id |
| `assets/conformance/` | the black-box suite apic runs against a running API |
| `scripts/check_conformance.py` | the checker a template runs in `task ci` |

## Review an API against the standard

Use this for any API, including one on no template.

1. Ask which groups apply if the repo doesn't say: does it receive
   messages, publish events, keep events as data?
2. When you don't already have the list in view, read
   `references/catalogue.md`. For each requirement in those groups,
   find the evidence in the repo: the lint rule in its ruleset, the
   scenario in its features, the gate in its Taskfile or CI. Evidence is
   something that fails when the requirement breaks. A sentence in a README
   is not evidence.
3. If the API is running and the user owns it, run the suite against it
   (below). A black-box failure outranks anything the repo claims.
4. Report one row per requirement: id, level, **proven** (with the path
   to the gate), **gap**, or **waived** (with the reason). Lead with the
   MUST gaps. Don't fix anything until the user asks.

## Make a template conform

1. Copy the bundled house ruleset into the template's rules, when they
   differ from it, unchanged, and lint every contract with it. A rule the platform cannot meet (an API
   gateway that answers 401 with its own body, say) is turned off in the
   template's own `.spectral.yaml`, and the requirement gets a waiver
   naming the platform limit. Never edit the copied ruleset.
2. Write `conformance.json` at the repo root:

   ```json
   {
     "standard": "0.1.0",
     "groups": ["core", "asyncapi"],
     "requirements": {
       "API-CON-004": { "task": "spec:lint" },
       "API-BEH-002": { "task": ["acceptance"] },
       "API-REQ-002": { "task": "spec:lint", "waiver": "API Gateway answers 401 and 429 with its own body" }
     }
   }
   ```

   Map each id to the task that fails when the requirement breaks, and
   name the task `ci` actually runs (the umbrella that starts the stack,
   not a helper it never calls). A waiver beside a task means the task
   proves part of it; say which part is missing. When `task ci` runs its
   parts from a script, the checker can't follow it: list the tasks the
   script runs under `"ci"` (`["ci:static", "acceptance"]`).
3. When `task ci` doesn't run it yet, add the check, running the copy of
   `scripts/check_conformance.py` the template pins (its skills manifest
   fetches this skill by commit):

   ```yaml
   standard:check:
     desc: Gate - every requirement of the API standard is proven by a task ci runs, or waived with a reason
     cmds:
       - python3 .claude/skills/api-standard/scripts/check_conformance.py .
   ```

   It exits 0 when conformant, 1 with one line per gap, 2 when it cannot
   run. It fails on an unmapped requirement, an unknown id, a task that is
   missing or that `ci` never reaches, an empty waiver, and a mapping made
   against another MAJOR.MINOR of the standard.
4. Run the suite against the stack `task ci` starts, in the same task
   that runs the features, so it proves the built API on its real runtime.

## Run the black-box suite

The suite is three files of requests: `must.http` (every API),
`security.http` (APIs with secured operations or rate limits) and
`should.http` (SHOULD requirements; a failure is a gap to fix or waive).
Each request's description names the ids it proves. Point it at the API
with variables rather than editing the files:

```bash
apic run must.http security.http \
  --var baseUrl=http://localhost:8787 --var major=v0 \
  --var writePath=/v0/beers \
  --var 'writeBodyWithUnknownField={"name": "x", "conformance_unknown_field": true}' \
  --var securedPath=/v0/beers --var ratePath=/v0/beers
```

`writeBodyWithUnknownField` must be a body the operation would accept
except for the one extra field, so a 400 proves the unknown field was
refused rather than a missing one. `rate-limit` keeps sending until the
API answers 429, so run `security.http` only against a stack the user
owns, never production. Read `assets/conformance/http-client.env.json`
when you need every variable and its default; `assets/conformance/apic.yaml`
sets the default environment when you copy the suite into a project.

## Changing the standard

The catalogue lives in hungovercoders/agent-standards. A new or changed
MUST is a standard change: it needs a decision record there, a version
bump (a new requirement is a minor, a stricter one is a minor plus a
note, removing one marks it `retired` and is a major) and a pull request
in each template that maps it. Never reword a requirement so a template
passes; waive it in that template instead.

## Don'ts

- Don't map a requirement to a task that wouldn't fail when it breaks.
  A mapping is a claim that the gate proves it.
- Don't waive a MUST without the reason a reviewer can check.
- Don't weaken a template's gate, the ruleset or the suite to get green.

## When not to use

- Writing or reviewing the OpenAPI document itself: `openapi-authoring`.
  Events and AsyncAPI: `asyncapi-authoring`. Data contracts:
  `odcs-authoring`. Those skills own the how; this one checks the what.
- A security review deeper than the standard's checks: `api-security`.
- Building an API on a template: that template's `write-spec` and
  `implement-api` skills, which this standard holds to account.
- Committing or opening the PR for a conformance change: `commit-and-pr`.
