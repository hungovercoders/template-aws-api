# Contract-first APIs on AWS

> A course on building an API that other teams can depend on, taught through
> [template-aws-api](https://github.com/hungovercoders/template-aws-api): a
> template where you describe the API and everything else is already there.

Most APIs are easy to start and hard to trust. The code runs, but nobody can
say exactly what it promises, whether a change will break a consumer, or
whether "done" means anything more than "it worked when I tried it".

This course is about the practices that fix that. Each one is small and well
known. What is unusual is having all of them in one place, wired together,
and enforced by checks instead of by good intentions. The template is that
place, so every lesson shows a practice twice: as an idea, and as something
you can run.

## What you will learn

| Lesson | The practice | The question it answers |
| --- | --- | --- |
| [1](course/01-spec-first.md) | Spec first | What are we building, and who decides? |
| [2](course/02-behaviour.md) | Behaviour in plain language | How do we say what it does so anyone can check it? |
| [3](course/03-http-contract.md) | An HTTP contract | What exactly may a caller send and expect back? |
| [4](course/04-change.md) | Versioned change | How do we change it without breaking a consumer? |
| [5](course/05-messages.md) | Messages in | How do we take work from a queue and survive retries? |
| [6](course/06-events.md) | Events out | How do we tell others what happened, reliably? |
| [7](course/07-data.md) | Events as data | How do we keep what happened so it can be analysed? |
| [8](course/08-testing.md) | Tests against the real thing | How do we know it works, not just that the mocks agree? |
| [9](course/09-gates.md) | Gates | When is it done? |
| [10](course/10-deploying.md) | Safe deployment | How does it reach AWS without stored keys or surprises? |
| [11](course/11-operating.md) | Operability | Who is told when it fails, and what do they do? |
| [12](course/12-agents.md) | Working with an AI agent | How do we let an agent write the code and still trust it? |

## Who it is for

- **Developers** who want to see a complete, working answer to "how should
  an API be put together?" and take the parts they need.
- **Teams integrating services**, who need each interface between them, HTTP,
  messages, events and data, to be something both sides can rely on.
- **Anyone using an AI coding agent**, who wants the agent to do the typing
  while the requirement and the proof stay with people.

You need to be comfortable reading TypeScript and a little YAML. You do not
need to know AWS well: the lessons explain the services as they come up.

## How to take it

Every lesson has the same shape:

1. **The problem** the practice exists to solve.
2. **The practice**, in general terms.
3. **How the template does it**: the files, the commands, and the check that
   holds it in place.
4. **Try it**, on the worked example, the Beer Catalogue API.
5. **Check yourself**: a few questions, with the answers folded away.

Start with [What the template is](start/the-template.md), then
[get the example running](start/run-the-example.md) so you have something to
try each lesson on. The lessons build on each other, but each also stands on
its own if you came for one topic.

The whole course takes an afternoon. The example runs on your machine, on a
local copy of AWS, so it costs nothing and needs no AWS account.
