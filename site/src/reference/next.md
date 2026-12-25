# Where to go next

## Build an API of your own

On GitHub, open
[template-aws-api](https://github.com/hungovercoders/template-aws-api) and
choose **Use this template**. Then, in your new repository:

1. **Install the tools**: `mise trust && mise install`.
2. **Write the spec**, with an agent (`/write-spec`) or by hand.
3. **Make it yours**: `task adopt`, once. It removes what belongs only to
   the template, this course included, and writes a README that describes
   your API.
4. **Have it built**: `/implement-api`, or implement it yourself, until
   `task ci` is green.
5. **Deploy when you are ready.** Nothing deploys until you opt in.

The repository's
[README](https://github.com/hungovercoders/template-aws-api#readme) has each
step in full.

## The guides

The course explains why. The guides in the repository are the reference for
how, each written for one reader at one moment.

| Guide | Read it when |
| --- | --- |
| [Writing the spec](https://github.com/hungovercoders/template-aws-api/blob/main/docs/spec.md) | Writing or changing a contract or a scenario |
| [Testing](https://github.com/hungovercoders/template-aws-api/blob/main/docs/testing.md) | A gate fails, or you want to run the API locally |
| [Deploying](https://github.com/hungovercoders/template-aws-api/blob/main/docs/deploying.md) | Putting an API on AWS, or wiring up sign-in |
| [Events as data](https://github.com/hungovercoders/template-aws-api/blob/main/docs/data.md) | Writing the data contract or querying the data |
| [Runbook](https://github.com/hungovercoders/template-aws-api/blob/main/docs/runbook.md) | An alarm has fired |
| [Contributing](https://github.com/hungovercoders/template-aws-api/blob/main/CONTRIBUTING.md) | Changing an API, or the template itself |

`task` on its own lists every command, each with a one-line description.

## The standards the template builds on

Nothing in the template is a private invention. Each part follows a public
standard, so what you learn here applies elsewhere.

| For | Standard |
| --- | --- |
| HTTP contracts | [OpenAPI](https://www.openapis.org) |
| Messages and events | [AsyncAPI](https://www.asyncapi.com) |
| The event envelope | [CloudEvents](https://cloudevents.io) |
| Data contracts | [Open Data Contract Standard](https://bitol-io.github.io/open-data-contract-standard/) |
| Scenarios | [Gherkin](https://cucumber.io/docs/gherkin/) |
| Errors | [RFC 9457, Problem Details](https://www.rfc-editor.org/rfc/rfc9457) |
| Versions | [Semantic Versioning](https://semver.org) |
| Objectives | [OpenSLO](https://github.com/OpenSLO/OpenSLO) |
| Logs | [OpenTelemetry's log data model](https://opentelemetry.io/docs/specs/otel/logs/data-model/) |
| Tracing | [W3C Trace Context](https://www.w3.org/TR/trace-context/) |

## Take one practice, if not all

You do not have to adopt the template to use what it teaches. If you take
one thing to an existing service, in rough order of value for effort:

1. **Validate requests against your contract**, at the edge, and delete the
   hand-written checks.
2. **Check every response in your tests against the contract.**
3. **Add a compatibility check to your pipeline**, so a breaking change is a
   decision.
4. **Give every alarm a runbook entry**, and delete the alarms nobody can
   act on.
5. **Replace stored cloud keys in your pipeline with OIDC.**
6. **Write the outbox** the next time you are about to save and then
   publish.

## Improve the course

This site is in the template's repository, under `site/`. If something is
wrong or unclear, the edit link at the top of each page opens it on GitHub,
or [raise an issue](https://github.com/hungovercoders/template-aws-api/issues).
