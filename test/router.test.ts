// What the router answers whatever the operations do (the API standard's
// REQ-004, SEC-004 and SEC-005): an operation that is not built yet, an
// operation that fails, the headers of every answer, and who CORS lets in.
import { readFileSync } from "node:fs";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { expect, test, vi } from "vitest";

// One contract of two operations, so the router can be driven without a spec.
vi.mock("../src/lib/contract.ts", () => {
  const operation = (operationId: string, routeKey: string) => ({ operationId, routeKey, parameters: [], responses: {}, secured: false, version: "0.1.0" });
  const operations = [operation("list_things_v0", "GET /v0/things"), operation("count_things_v0", "GET /v0/things/count")];
  return {
    operationForRouteKey: (routeKey: string) => operations.find((candidate) => candidate.routeKey === routeKey),
    validateRequest: (_operation: unknown, input: { pathParameters: object; queryParameters: object; body: unknown }) => ({
      ok: true,
      request: { path: input.pathParameters, query: input.queryParameters, body: input.body },
    }),
  };
});

const { createHandler } = await import("../src/lib/router.ts");

const secret = "connection to db-internal:5432 refused for user admin";
// count_things_v0 is in the contract and has no handler; list_things_v0 fails.
const handler = createHandler({
  list_things_v0: async () => {
    throw new Error(secret);
  },
  // The stand-in's operations are not the generated contract's, whatever spec this repository has.
} as never);
const call = async (routeKey: string) =>
  (await handler({ routeKey, headers: {}, requestContext: { requestId: "r" } } as unknown as APIGatewayProxyEventV2, {} as never, () => {})) as APIGatewayProxyStructuredResultV2;
vi.spyOn(console, "log").mockImplementation(() => {});
vi.spyOn(console, "error").mockImplementation(() => {});

test("an operation in the contract with no handler yet answers 501, not 404", async () => {
  const response = await call("GET /v0/things/count");
  expect(response.statusCode).toBe(501);
  expect(response.headers?.["content-type"]).toBe("application/problem+json");
  expect(JSON.parse(String(response.body))).toMatchObject({ status: 501, title: "Not Implemented" });
});

test("an operation that fails answers a bare 500: no stack, no internal message", async () => {
  const response = await call("GET /v0/things");
  expect(response.statusCode).toBe(500);
  expect(JSON.parse(String(response.body))).toEqual({ type: "about:blank", title: "Internal Server Error", status: 500 });
  expect(response.body).not.toContain("db-internal");
  expect(response.body).not.toMatch(/\bat .*\.ts/);
});

test("every answer the function gives says nosniff, whatever produced it", async () => {
  for (const routeKey of ["GET /v0/things", "GET /v0/things/count", "GET /nowhere"]) {
    expect((await call(routeKey)).headers?.["x-content-type-options"], routeKey).toBe("nosniff");
  }
});

test("CORS is API Gateway's, and lets in only the origins the owner names", () => {
  const main = readFileSync("infra/main.tf", "utf8");
  const variables = readFileSync("infra/variables.tf", "utf8");
  // Only the named origins, and no CORS at all until one is named.
  expect(main).toMatch(/allow_origins\s*=\s*var\.cors_allowed_origins\n/);
  expect(main).toMatch(/for_each\s*=\s*length\(var\.cors_allowed_origins\) > 0 \? \[1\] : \[\]/);
  expect(variables).toMatch(/variable "cors_allowed_origins" \{[^}]*default\s*=\s*\[\]/);
});
