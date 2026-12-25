# 10. Deploying it safely

> After this lesson you can explain how the same infrastructure code serves
> your laptop and AWS, how a pipeline deploys without stored keys, and what
> stops a deploy from doing damage.

## The problem

Deployment is where good intentions meet a cloud account. The common
failures are well known:

- Infrastructure is clicked together in a console, so nobody can rebuild it
  or say what changed.
- Long-lived access keys sit in the pipeline's secrets, waiting to leak.
- The pipeline's role can do anything, so one bad change can do anything.
- Resources have no owner, and the bill has no explanation.
- A dependency updates itself overnight and the build changes without a
  commit.

## The practice

- **Infrastructure as code**, and the *same* code everywhere.
- **Short-lived credentials** issued to the pipeline on demand. No stored
  keys.
- **Least privilege**, with a ceiling the deploy itself cannot raise.
- **Every resource owned and every stack budgeted**, by rule.
- **Every dependency pinned**, so the system changes only by a commit.

## How the template does it

### One definition, two places

Everything is Terraform in `infra/`. `task dev` and the tests apply it to AWS
Emulator on your machine. `task deploy` applies the same files to AWS.
There is no "local version" of the infrastructure to drift from the real one
([lesson 8](08-testing.md)).

Where possible Terraform reads the spec, so the two cannot disagree:

| In the spec | In AWS |
| --- | --- |
| The contract's paths | One API Gateway route per operation |
| `security` on an operation | A JWT authorizer on exactly those routes |
| `x-rate-limit` | Throttling on that version's routes |
| An SLO | The threshold of an alarm ([lesson 11](11-operating.md)) |
| The data contract's retention | The bucket's lifecycle rules |

A contract that asks for authentication cannot be deployed open: Terraform
refuses a secured route with no token issuer configured.

### Deploying is opt-in

Nothing in `task ci` touches AWS, and the whole template works without an
AWS account. You add an account when you are ready, in three steps:

1. **Bootstrap, once**, with administrator credentials:
   `task aws:bootstrap NAME=my-api REPO=my-org/my-api`.
2. **Give GitHub the outputs**, as repository variables. None is a secret.
3. **Push to `main`.** When the gates are green, the pipeline deploys.

### No stored keys

The bootstrap creates an IAM role that GitHub Actions assumes through
**OIDC**. GitHub proves to AWS which repository and branch a job is running
for, and AWS hands that job credentials that last for the job. No access key
is created, so there is none to store, rotate or leak. The role can be
assumed only from the repository's `main` branch.

### A ceiling on permissions

The bootstrap also creates a **permissions boundary**: the most that any
role belonging to the stack may ever be allowed. The deploy role can only
create roles that carry it. So a change to `infra/`, however it is written
and whoever wrote it, cannot grant a function more than the boundary
allows. Widening it is a separate, deliberate act with administrator
credentials.

### What is deployed is what was tested

The deploy job does not build. It deploys the bundle the gates already
passed, so no dependency's install script ever runs while AWS credentials
are present. After deploying it runs the smoke test against the real stack
and fails if that fails.

### Owned and budgeted, by rule

Every resource carries tags saying which domain and team own it, which
service it belongs to and which repository it came from. A gate,
`tags:check`, fails for a resource that would be created without them.

The owner and the monthly budget are the owner's to say, once, in two small
files. Until they are filled in, nothing is applied, locally or to AWS. An
AWS budget named after the stack then warns at 80% of the amount, and when
the month is forecast to exceed it.

Neither value is guessed by a tool. An agent is told to ask.

### Guard rails on data

The table has deletion protection on, so a deploy that would replace it, or
a destroy typed in the wrong terminal, is refused. Taking protection off is
an explicit step. The table also has point-in-time recovery, and the runbook
has the steps to restore it.

### Pinned, everywhere

Every tool, package, GitHub Action and Terraform provider is one exact,
locked version. Actions are pinned to a commit, not a tag that can be moved.
`task pins:check` fails on anything looser.

Updates arrive as pull requests from a bot, each one run through every gate.
A new release is proposed only once it is a few days old, because a
compromised package is usually found and withdrawn within that time.

So the supply chain changes only through reviewed, tested commits.

## Try it

You do not need an AWS account for this.

```sh
task tags                  # the tags a stack would carry
task resources             # with task dev running: what the stack is made of
task infra:validate        # the plan tests: what Terraform would create, checked
task pins:check
```

Then open `infra/tags.auto.tfvars.json` in the example. Blank the `team`
value and run `task dev`. It refuses, and tells you why. Put it back.

If you do have an account to experiment in, the
[deploying guide](https://github.com/hungovercoders/template-aws-api/blob/main/docs/deploying.md)
walks through the bootstrap.

## Why it is worth it

- **Local and production cannot drift**, because they are one definition.
- **A leaked pipeline secret is impossible**, because there is no secret.
- **The blast radius of a bad change is bounded** by something the change
  itself cannot edit.
- **Every resource and every pound on the bill has an owner.**

The cost is setup: a bootstrap step, and tags and a budget to decide before
the first deploy. Each is a few minutes, once, and each replaces a question
that is otherwise asked during an incident.

## Check yourself

<details>
<summary>How does the pipeline authenticate to AWS without a stored
key?</summary>

Through OIDC. GitHub vouches for the job's repository and branch, and AWS
issues credentials that last only for that job.
</details>

<details>
<summary>What does a permissions boundary add to a least-privilege deploy
role?</summary>

A ceiling on the roles the deploy creates. Even if the infrastructure code
asks for more, the stack's functions cannot be granted it.
</details>

<details>
<summary>Why does the deploy job not run the build?</summary>

So that it deploys exactly what was tested, and so that no third-party
install script runs while AWS credentials are present.
</details>

Next: [Running it](11-operating.md).
