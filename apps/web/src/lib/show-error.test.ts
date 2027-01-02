import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";

import { ORPCError } from "@orpc/client";
import { toast } from "@repo/ui/lib/toast";

import { isRefusal, showError } from "./show-error.ts";

const shown = mock.method(toast, "error", () => "toast");
const lastToast = () => shown.mock.calls.at(-1)?.arguments;

const refused = (body: string | { code: string; message: string }) =>
  Object.assign(new Error("Bad Request"), { error: body, status: 400, statusText: "Bad Request" });

describe("showError", () => {
  test("an error's own message", () => {
    showError(new ORPCError("CONFLICT", { message: 'The slug "deals" is taken.' }));
    assert.deepEqual(lastToast(), ['The slug "deals" is taken.']);
  });

  test("a reorder refused because the list changed asks a person to try again", () => {
    showError(
      new ORPCError("BAD_REQUEST", {
        data: { reason: "list-changed" },
        message: "Name every view of Deals in its new order: 4 of them, not 3.",
      }),
    );
    assert.deepEqual(lastToast(), ["This list changed in the meantime. Try again."]);
  });

  test("better-auth's reason, from its answer's body; the status when it gave none", () => {
    showError(refused({ code: "INVALID_TOKEN", message: "Invalid token" }));
    assert.deepEqual(lastToast(), ["Invalid token"]);
    showError(refused("<html>Bad gateway</html>"));
    assert.deepEqual(lastToast(), ["That didn't go through (400). Try again."]);
  });

  test("the text given for a throw that wasn't an Error", () => {
    showError("Couldn't remove them.");
    assert.deepEqual(lastToast(), ["Couldn't remove them."]);
  });
});

describe("isRefusal", () => {
  test("an answer that says the caller's read is out of date", () => {
    for (const error of [
      new ORPCError("NOT_FOUND"),
      new ORPCError("FORBIDDEN"),
      new ORPCError("UNAUTHORIZED"),
      new ORPCError("CONFLICT"),
      new ORPCError("BAD_REQUEST", { data: { reason: "list-changed" } }),
      new ORPCError("PRECONDITION_FAILED", { data: { reason: "table-changed" } }),
    ]) {
      assert.equal(isRefusal(error), true, error.code);
    }
  });

  test("a bad ask, an unmet precondition or a blip isn't one", () => {
    for (const error of [
      new ORPCError("BAD_REQUEST"),
      new ORPCError("PRECONDITION_FAILED"),
      new ORPCError("SERVICE_UNAVAILABLE"),
      new Error("Failed to fetch"),
    ]) {
      assert.equal(isRefusal(error), false, error.message);
    }
  });
});
