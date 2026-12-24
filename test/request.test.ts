// What the router does with a request before an operation sees it: a query
// parameter arrives as a string, and leaves as what the contract says it is.
import { expect, test } from "vitest";
import { validateRequest, type Operation } from "../src/lib/contract.ts";

// Each its own operation: the router compiles an operation's parameters once.
let made = 0;
const operation = (...parameters: Operation["parameters"]): Operation => ({ operationId: `list_things_${made++}_v0`, method: "GET", path: "/v0/things", routeKey: "GET /v0/things", parameters, responses: {}, secured: false, version: "0.1.0" });
const query = (op: Operation, rawQueryString: string, queryParameters: Record<string, string>) => validateRequest(op, { pathParameters: {}, queryParameters, rawQueryString, body: undefined });
const styles = { name: "styles", in: "query", schema: { type: "array", items: { type: "string", enum: ["ipa", "stout", "sour"] }, maxItems: 2 } };

test("a query parameter that is an array is given to the operation as one, however many values were sent", () => {
  // API Gateway joins a repeated parameter's values with commas.
  expect(query(operation(styles), "styles=ipa&styles=stout", { styles: "ipa,stout" })).toEqual({ ok: true, request: { path: {}, query: { styles: ["ipa", "stout"] }, body: undefined } });
  expect(query(operation(styles), "styles=ipa", { styles: "ipa" })).toEqual({ ok: true, request: { path: {}, query: { styles: ["ipa"] }, body: undefined } });
  // Left out, it is left out: an array is not made of nothing.
  expect(query(operation(styles), "", {})).toEqual({ ok: true, request: { path: {}, query: {}, body: undefined } });
});

test("the items of an array are held to the contract, and coerced like any other parameter", () => {
  expect(query(operation(styles), "styles=ipa&styles=lager", { styles: "ipa,lager" })).toEqual({ ok: false, violations: [{ in: "query", pointer: "/styles/1", message: "must be equal to one of the allowed values" }] });
  expect(query(operation(styles), "styles=ipa&styles=stout&styles=sour", { styles: "ipa,stout,sour" })).toEqual({ ok: false, violations: [{ in: "query", pointer: "/styles", message: "must NOT have more than 2 items" }] });
  const years = { name: "years", in: "query", schema: { type: "array", items: { type: "integer" } } };
  expect(query(operation(years), "years=2024&years=2025", { years: "2024,2025" })).toMatchObject({ ok: true, request: { query: { years: [2024, 2025] } } });
  expect(query(operation(years), "years=2024&years=soon", { years: "2024,soon" })).toMatchObject({ ok: false, violations: [{ in: "query", pointer: "/years/1" }] });
});

test("a comma inside a value is not taken for one between two values", () => {
  const names = { name: "names", in: "query", schema: { type: "array", items: { type: "string" } } };
  expect(query(operation(names), "names=Smith%2C%20Jo&names=Lee", { names: "Smith, Jo,Lee" })).toMatchObject({ ok: true, request: { query: { names: ["Smith, Jo", "Lee"] } } });
  // Without the query string as sent there is only the joined value to go by.
  expect(validateRequest(operation(names), { pathParameters: {}, queryParameters: { names: "a,b" }, body: undefined })).toMatchObject({ ok: true, request: { query: { names: ["a", "b"] } } });
});

test("an array that does not repeat is split as its style says", () => {
  const list = (style: string | undefined) => ({ name: "ids", in: "query", explode: false, ...(style ? { style } : {}), schema: { type: "array", items: { type: "integer" } } });
  expect(query(operation(list(undefined)), "ids=1,2,3", { ids: "1,2,3" })).toMatchObject({ ok: true, request: { query: { ids: [1, 2, 3] } } });
  expect(query(operation(list("pipeDelimited")), "ids=1%7C2", { ids: "1|2" })).toMatchObject({ ok: true, request: { query: { ids: [1, 2] } } });
  expect(query(operation(list("spaceDelimited")), "ids=1%202", { ids: "1 2" })).toMatchObject({ ok: true, request: { query: { ids: [1, 2] } } });
  // A style other than form does not repeat unless it says so.
  expect(query(operation({ ...list("pipeDelimited"), explode: undefined }), "ids=1%7C2", { ids: "1|2" })).toMatchObject({ ok: true, request: { query: { ids: [1, 2] } } });
});

test("a parameter that is not an array is untouched by any of this", () => {
  const limit = { name: "limit", in: "query", schema: { type: "integer", default: 20 } };
  const name = { name: "name", in: "query", schema: { type: "string" } };
  expect(query(operation(limit, name), "limit=5&name=a,b", { limit: "5", name: "a,b" })).toEqual({ ok: true, request: { path: {}, query: { limit: 5, name: "a,b" }, body: undefined } });
  expect(query(operation(limit), "", {})).toMatchObject({ ok: true, request: { query: { limit: 20 } } });
});
