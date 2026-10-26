import assert from "node:assert/strict";
import { test } from "node:test";
import { ORPCError } from "@orpc/client";

import { STALE_WORKSPACE_REASON } from "@repo/contract/workspace/workspace-contract";

import { isStaleWorkspaceError, staleWorkspaceError } from "./stale-workspace";

test("the server's stale-tab CONFLICT is recognized by its reason", () => {
  assert.equal(
    isStaleWorkspaceError(
      new ORPCError("CONFLICT", {
        data: { reason: STALE_WORKSPACE_REASON },
        message: "This tab is showing a workspace you're no longer a member of. Reload the page.",
      }),
    ),
    true,
  );
});

test("the CONFLICT a held call fails with is one too", () => {
  const held = staleWorkspaceError();
  assert.equal(held.code, "CONFLICT");
  assert.equal(isStaleWorkspaceError(held), true);
});

test("other CONFLICTs never count as a stale tab", () => {
  assert.equal(
    isStaleWorkspaceError(new ORPCError("CONFLICT", { message: 'The slug "deals" is taken.' })),
    false,
  );
  assert.equal(
    isStaleWorkspaceError(new ORPCError("CONFLICT", { data: { reason: "slug-taken" } })),
    false,
  );
  assert.equal(
    isStaleWorkspaceError(new ORPCError("CONFLICT", { data: "stale-workspace" })),
    false,
  );
});

test("other codes and plain errors don't either", () => {
  assert.equal(
    isStaleWorkspaceError(new ORPCError("FORBIDDEN", { data: { reason: STALE_WORKSPACE_REASON } })),
    false,
  );
  assert.equal(isStaleWorkspaceError(new Error("Failed to fetch")), false);
});
