import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ORPCError } from "@orpc/client";

import { staleWorkspaceError } from "@/orpc/stale-workspace";

import { errorToShow } from "./show-error";

describe("errorToShow", () => {
  test("an error's own message", () => {
    assert.equal(errorToShow(new Error("Couldn't save.")), "Couldn't save.");
    assert.equal(
      errorToShow(new ORPCError("CONFLICT", { message: 'The slug "deals" is taken.' })),
      'The slug "deals" is taken.',
    );
  });

  test("the text given for a throw that wasn't an Error", () => {
    assert.equal(errorToShow("Couldn't remove them."), "Couldn't remove them.");
  });

  test("nothing for a stale-workspace refusal: the stale-tab toast covers it", () => {
    assert.equal(errorToShow(staleWorkspaceError()), null);
  });
});
