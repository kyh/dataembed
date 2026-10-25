import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { NextRequest } from "next/server";
import { z } from "zod";

import * as route from "./route";

const base = "http://localhost:3000/api/v1";

const post = (path: string, body: string, headers: Record<string, string> = {}) =>
  route.POST(
    new NextRequest(`${base}${path}`, {
      body,
      headers: { "content-type": "application/json", ...headers },
      method: "POST",
    }),
  );

const errorBodySchema = z.object({ code: z.string(), message: z.string().min(1) });

const assertJsonError = async (response: Response, status: number, code: string) => {
  assert.equal(response.status, status);
  assert.match(response.headers.get("content-type") ?? "", /application\/json/u);
  const body = errorBodySchema.parse(await response.json());
  assert.equal(body.code, code);
};

describe("REST endpoint", () => {
  test("keeps the origin guard, and refuses in JSON", async () => {
    await assertJsonError(
      await post("/workspace/get", "{}", { origin: "https://evil.example" }),
      403,
      "FORBIDDEN",
    );
  });

  test("answers a caller with neither a session nor an API key with a JSON 401", async () => {
    await assertJsonError(await post("/workspace/get", "{}"), 401, "UNAUTHORIZED");
  });

  // Authentication runs before input validation, so a well-formed body from an anonymous caller
  // is a 401; a body that isn't JSON at all is refused before any procedure runs.
  test("answers a malformed body with a JSON 400", async () => {
    await assertJsonError(await post("/records/list", "{not json"), 400, "BAD_REQUEST");
  });

  test("answers an unknown operation with a JSON 404", async () => {
    await assertJsonError(await post("/records/nope", "{}"), 404, "NOT_FOUND");
  });

  test("serves no CORS headers", async () => {
    const response = await post("/workspace/get", "{}");
    const allowed = [...response.headers].filter(([name]) => name.startsWith("access-control"));

    assert.deepEqual(allowed, []);
  });
});
