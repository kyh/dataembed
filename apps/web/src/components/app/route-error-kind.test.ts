import assert from "node:assert/strict";
import { test } from "node:test";
import { ORPCError } from "@orpc/client";

import { staleWorkspaceError } from "@/orpc/stale-workspace";

import { MALFORMED_LINK_MESSAGE, missingMessage, routeErrorKind } from "./route-error-kind";

test("each refusal maps to how the page shows it", () => {
  assert.equal(
    routeErrorKind(new ORPCError("NOT_FOUND", { message: "No such object" })),
    "missing",
  );
  assert.equal(routeErrorKind(new ORPCError("BAD_REQUEST", { message: "Bad id" })), "missing");
  assert.equal(routeErrorKind(new ORPCError("FORBIDDEN")), "forbidden");
  assert.equal(routeErrorKind(staleWorkspaceError()), "stale");
  // Only the stale-tab CONFLICT means the tab is out of date; a taken name is another answer.
  assert.equal(routeErrorKind(new ORPCError("CONFLICT", { message: "Name taken" })), "unexpected");
  assert.equal(routeErrorKind(new ORPCError("INTERNAL_SERVER_ERROR")), "unexpected");
  assert.equal(routeErrorKind(new Error("network down")), "unexpected");
});

test("a malformed id gets plain copy; an unknown one keeps the service's message", () => {
  assert.equal(
    missingMessage(
      new ORPCError("BAD_REQUEST", {
        message: 'Record ID: Invalid record id: "id" expects a UUID.',
      }),
    ),
    MALFORMED_LINK_MESSAGE,
  );
  assert.equal(
    missingMessage(
      new ORPCError("NOT_FOUND", { message: 'No object "gizmos" in this workspace.' }),
    ),
    'No object "gizmos" in this workspace.',
  );
});
