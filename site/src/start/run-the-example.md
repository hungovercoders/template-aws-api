# See it running

> After this page you have the worked example, the Beer Catalogue API,
> running on your machine, and you have run every check against it.

The template ships with a finished API built on it: a catalogue of beers that
staff manage and drinkers rate. It has an HTTP API, takes ratings from a
queue, publishes events, and keeps them as data. Every lesson's "Try it" uses
it.

## 1. Set up your machine

You need [mise](https://mise.jdx.dev), which installs every other tool at the
version the repository pins, so your machine and CI run the same ones. On
macOS you also need Docker, because the local copy of AWS runs in it there.

| | macOS | Linux, and Windows in WSL 2 |
| --- | --- | --- |
| Install mise | `brew install mise` | `curl https://mise.run \| sh` |
| Local AWS | Docker Desktop, running, with 4 GB of memory | Nothing to install |

Open a new terminal afterwards, so your shell picks mise up.

## 2. Make the example

```sh
git clone https://github.com/hungovercoders/template-aws-api.git
cd template-aws-api
mise trust && mise install
task example -- beer-catalogue implementation
cd .local/examples/beer-catalogue-implementation && mise trust
```

`task example` lays the example over the template and gives you a repository
of its own, exactly what a team that built this API would have.

## 3. Run it

**Terminal 1.** Start the API and leave it running:

```sh
task dev
```

The first run takes a few minutes. It fetches AWS Emulator, a local copy of
AWS, starts it, and applies the API's Terraform to it. Then it prints the
API's URL and a token. `Ctrl-C` stops it and throws the stack away.

**Terminal 2.** Use it, in the same folder:

```sh
task http          # pick a request and send it; the response is held to the contract
task events:tail   # follow the events the API publishes
task resources     # list every AWS resource the stack is made of
task data:query    # query the events kept in S3, with SQL
```

Add a beer with `task http`, and watch the event appear in `task events:tail`.
That is the whole architecture from the last page, working.

## 4. Run every check

Stop `task dev` first, or give the checks a port of their own:

```sh
task ci                       # every check, in order: about ten minutes
EMULATOR_PORT=9298 task ci    # the same, beside a running task dev
```

`task ci` is the definition of done. It lints the contracts, runs the unit
tests, starts stacks of its own, runs every scenario against the real Lambda,
fuzzes the API, and tests the data that landed in S3. When it is green, the
API does what its spec says.

## What to look at

Before the first lesson, open these in the example. They are the three kinds
of file the course keeps coming back to.

| File | What it is |
| --- | --- |
| `specs/features/catalogue.feature` | What the API does, in sentences |
| `specs/contracts/openapi.v0.yaml` | What a caller may send and expect back |
| `src/operations/create_beer_v0.ts` | The logic for one operation, and nothing else |

Notice what is missing from `src/operations/`: no routing, no parsing, no
validation, no error formatting. Those are the skeleton's.

## If something goes wrong

- **`task dev` says the port is in use.** Another stack is running. Stop it,
  or set `EMULATOR_PORT` to another port.
- **The emulator will not start on macOS.** Check that Docker is running and
  has at least 4 GB of memory.
- **A check fails.** Each check fails for one reason and says what it is. The
  [testing guide](https://github.com/hungovercoders/template-aws-api/blob/main/docs/testing.md)
  lists them all.

Next: [Lesson 1, The spec is the requirement](../course/01-spec-first.md).
