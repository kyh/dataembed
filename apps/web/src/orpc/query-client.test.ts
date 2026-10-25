import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { ORPCError } from "@orpc/client";

import { createQueryClient, shouldRetryQuery } from "./query-client";

/**
 * Dropping either half of the serializer wiring is invisible to typecheck and to
 * the browser until a `Date` arrives as a string, because both halves take and
 * return `any`. These pin that the pair is installed and agrees with itself
 * across the JSON hop the hydration payload really makes.
 */

const options = createQueryClient().getDefaultOptions();
const { serializeData } = options.dehydrate ?? {};
const { deserializeData } = options.hydrate ?? {};

describe("dehydrate/hydrate", () => {
  test("revives every rich type the RPC protocol supports", () => {
    assert.ok(serializeData, "dehydrate.serializeData must be configured");
    assert.ok(deserializeData, "hydrate.deserializeData must be configured");

    const data = {
      at: new Date("2020-01-01T00:00:00.000Z"),
      big: 123n,
      infinite: Number.POSITIVE_INFINITY,
      lookup: new Map([[1, "one"]]),
      missing: Number.NaN,
      tags: new Set(["a", "b"]),
      url: new URL("https://example.com/path?q=1"),
    };
    // oxlint-disable-next-line unicorn/prefer-structured-clone -- the hydration payload is a JSON hop; structuredClone would carry Map/Set/URL through intact and prove nothing
    const wire: unknown = JSON.parse(JSON.stringify({ wire: serializeData(data) })).wire;
    const revived: typeof data = deserializeData(wire);

    assert.deepStrictEqual(revived, data);
    assert.strictEqual(revived.url.href, data.url.href);
  });

  test("survives a pending query, whose dehydrated data is undefined", () => {
    assert.ok(serializeData, "dehydrate.serializeData must be configured");
    assert.ok(deserializeData, "hydrate.deserializeData must be configured");

    // `shouldDehydrateQuery` opts pending queries in, so the serializer is handed
    // `undefined` on any page that prefetches without awaiting.
    // oxlint-disable-next-line unicorn/no-useless-undefined -- serializeData's parameter is required; undefined is the case under test
    const revived: undefined = deserializeData(serializeData(undefined));

    assert.strictEqual(revived, undefined);
  });
});

describe("query retries", () => {
  test("never retries an answer that won't change", () => {
    for (const code of [
      "BAD_REQUEST",
      "CONFLICT",
      "FORBIDDEN",
      "NOT_FOUND",
      "PRECONDITION_FAILED",
      "UNAUTHORIZED",
    ]) {
      assert.equal(shouldRetryQuery(0, new ORPCError(code)), false, code);
    }
  });

  test("retries other failures twice", () => {
    for (const error of [
      new ORPCError("INTERNAL_SERVER_ERROR"),
      new ORPCError("BAD_GATEWAY"),
      new TypeError("Failed to fetch"),
    ]) {
      assert.equal(shouldRetryQuery(0, error), true);
      assert.equal(shouldRetryQuery(1, error), true);
      assert.equal(shouldRetryQuery(2, error), false);
    }
  });

  test("is the default for every query in the browser; the server tries once", () => {
    assert.equal(createQueryClient().getDefaultOptions().queries?.retry, shouldRetryQuery);
    assert.equal(createQueryClient("server").getDefaultOptions().queries?.retry, false);
  });
});
