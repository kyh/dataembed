import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ORPCError } from "@orpc/client";
import { toast } from "@repo/ui/components/sonner";

import { isRefusal, showError } from "./show-error";

/** The toast shown last (sonner keeps every toast it was asked for, Toaster or not). */
const lastToast = () => {
  const shown = toast.getHistory().at(-1);
  assert.ok(shown && "type" in shown, "a toast was shown");
  return shown;
};

/** As better-auth's client throws a refusal: the status text as its message, the body apart. */
const refused = (body: string | { code: string; message: string }) =>
  Object.assign(new Error("Bad Request"), { error: body, status: 400, statusText: "Bad Request" });

describe("showError", () => {
  test("an error's own message", () => {
    showError(new ORPCError("CONFLICT", { message: 'The slug "deals" is taken.' }));
    const shown = lastToast();
    assert.equal(shown.type, "error");
    assert.equal(shown.title, 'The slug "deals" is taken.');
    assert.equal(shown.duration, undefined);
  });

  test("a reorder refused because the list changed asks a person to try again", () => {
    showError(
      new ORPCError("BAD_REQUEST", {
        data: { reason: "list-changed" },
        message: "Name every view of Deals in its new order: 4 of them, not 3.",
      }),
    );
    assert.equal(lastToast().title, "This list changed in the meantime. Try again.");
  });

  test("better-auth's reason, from its answer's body; the status when it gave none", () => {
    showError(refused({ code: "INVALID_TOKEN", message: "Invalid token" }));
    assert.equal(lastToast().title, "Invalid token");
    showError(refused("<html>Bad gateway</html>"));
    assert.equal(lastToast().title, "That didn't go through (400). Try again.");
  });

  test("the text given for a throw that wasn't an Error", () => {
    showError("Couldn't remove them.");
    assert.equal(lastToast().title, "Couldn't remove them.");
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
