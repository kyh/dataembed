import assert from "node:assert/strict";
import { test } from "node:test";
import { ORPCError } from "@orpc/client";

import { routeErrorKind } from "./route-error-kind";

test("deterministic answers are not retried; everything else is", () => {
  assert.equal(
    routeErrorKind(new ORPCError("NOT_FOUND", { message: "No such object" })),
    "missing",
  );
  assert.equal(routeErrorKind(new ORPCError("BAD_REQUEST", { message: "Bad id" })), "missing");
  assert.equal(routeErrorKind(new ORPCError("FORBIDDEN")), "forbidden");
  assert.equal(routeErrorKind(new ORPCError("CONFLICT")), "stale");
  assert.equal(routeErrorKind(new ORPCError("INTERNAL_SERVER_ERROR")), "unexpected");
  assert.equal(routeErrorKind(new Error("network down")), "unexpected");
});
