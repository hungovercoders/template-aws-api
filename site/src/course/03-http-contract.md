# 3. The HTTP contract

> After this lesson you can say what an API contract is for, list what the
> template derives from one, and explain why validation belongs at the edge.

## The problem

A consumer of your API needs to know exactly what to send and what comes
back. Without a contract they learn it by reading your code, or by trial and
error, and whatever they observe becomes something you must never change.
Meanwhile your handlers fill up with hand-written checks, each slightly
different, and the documentation says something else again.

## The practice

**Contract first.** Describe the interface in a machine-readable document
before writing the code, and treat that document as the truth. For HTTP the
standard is [OpenAPI](https://www.openapis.org). Then make the contract do
work: validate with it, generate from it, test against it. A contract that
only sits beside the code will drift. One the code is derived from cannot.

## How the template does it

The contract is `specs/contracts/openapi.v0.yaml`. Here is one operation from
the example, shortened:

```yaml
/v0/beers:
  post:
    operationId: create_beer_v0
    summary: Add a beer to the catalogue
    requestBody:
      required: true
      content:
        application/json:
          schema: { $ref: "#/components/schemas/NewBeer" }
    security:
      - bearer_auth: []
    responses:
      "201": { description: The beer was added. }
      "400": { $ref: "#/components/responses/BadRequest" }
      "401": { $ref: "#/components/responses/Unauthorized" }
      "409": { $ref: "#/components/responses/Conflict" }
```

That one file feeds everything below. None of it is written by hand.

| From the contract | You get |
| --- | --- |
| Paths and methods | The API Gateway routes. Terraform reads them |
| Schemas | TypeScript types for every request and response |
| `operationId`s | The route table, and a stub per operation to fill in |
| Request schemas | Validation inside the Lambda, before your code runs |
| Response schemas | A check on every response the scenarios receive |
| `security` | A JWT authorizer on the operations that need a caller |
| Examples | A ready-to-send request per operation, and a mock |
| Everything | Generated requests that fuzz the API ([lesson 8](08-testing.md)) |

`task generate` produces the types and the route table. `task scaffold`
writes the stubs.

### Validation at the edge

The router checks every request against the contract before any operation
runs: its path, its query and its body. So the operation receives values that
are already valid and already typed:

```ts
export async function create_beer_v0({ body }: Context<"create_beer_v0">) {
  const beer = { id: randomUUID(), name: body.name.trim(), style: body.style, abv: oneDecimal(body.abv) };
  await putNewBeer(beer);
  return json(201, toBeer(beer), { location: `/v0/beers/${beer.id}` });
}
```

There is no `if (!body.name)` anywhere. The contract says `name` is required
and at most 60 characters, so a request without one never reaches this
function. The `400` a caller gets is the contract's, with the reasons listed.

### One shape for errors

Every error is `application/problem+json`, the format of
[RFC 9457](https://www.rfc-editor.org/rfc/rfc9457). A caller writes one error
handler and it works for every operation:

```json
{
  "type": "about:blank",
  "title": "Bad Request",
  "status": 400,
  "detail": "The request does not satisfy the contract.",
  "errors": [{ "in": "body", "pointer": "/abv", "message": "must be <= 20" }]
}
```

### Standards, checked

`task spec:lint` holds the contract to shared **house rules**
(`rules/house.yaml`), on top of the standard OpenAPI rules. Warnings fail.

| Rule | Why |
| --- | --- |
| Names are lower snake_case | Every API reads the same |
| Every operation has an `operationId` and a `summary`, and documents a `400` | The generators and the consumers both rely on them |
| Every error response is a problem document | One error handler for callers |
| Request bodies refuse unknown properties | A typo is an error, not silently ignored |
| Parameters are in the path or query | Nothing else is validated, so nothing else may be promised |

Rules for one API alone go in `.spectral.yaml`, which extends the house
rules and may not weaken them.

### Usable before it is built

A contract is useful the day it is written. `task mock` serves it, so a
consumer can start integrating against realistic answers while the API is
still unimplemented. `http/contract.http` has a request for every operation,
generated from the contract's examples, and `task http` sends them, holding
each response to the contract.

## Try it

With `task dev` running:

```sh
task http -- create_beer_v0    # send the example request
```

Now send one the contract refuses. `http/contract.http` is generated, so put
a request of your own beside it, in `http/try.http`:

```http
### A beer that is too strong
POST {{base_url}}/v0/beers
Authorization: Bearer {{token}}
Content-Type: application/json

{ "name": "Too Strong", "style": "ipa", "abv": 25 }
```

Run `task http`, pick it, and read the `400`. Then look for the code that
produced that message in `src/operations/`. There is none: it came from the
contract. Delete `http/try.http` when you are done.

## Why it is worth it

- **Consumers integrate against a document**, not your code or your
  availability.
- **A whole class of bugs cannot be written.** Input is valid and typed
  before your logic sees it.
- **Documentation cannot drift**, because it is the thing being enforced.

The cost: the contract must be good, and a loose contract validates little.
The house rules exist to keep it tight.

## Check yourself

<details>
<summary>Where is the check that <code>abv</code> is at most 20?</summary>

In the contract's schema. The router applies it before the operation runs.
</details>

<details>
<summary>Why must request bodies refuse unknown properties?</summary>

So a misspelt or unsupported field is reported to the caller. Accepting and
ignoring it hides the mistake, and makes it breaking to give that name a
meaning later.
</details>

Next: [Changing a contract without breaking anyone](04-change.md).
