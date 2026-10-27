import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ORPCError } from "@orpc/client";
import { toast } from "@repo/ui/components/sonner";

import { staleWorkspaceError } from "@/orpc/stale-workspace";

import { errorToShow, showWriteError, showWriteWarning } from "./show-error";

/** The toast shown last (sonner keeps every toast it was asked for, Toaster or not). */
const lastToast = () => {
  const shown = toast.getHistory().at(-1);
  assert.ok(shown && "type" in shown, "a toast was shown");
  return shown;
};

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

describe("showWriteWarning", () => {
  const warning = { attributeIds: [], message: "Saved to Acme.", recordIds: ["7"] };

  test("activity still being recorded is a passing note", () => {
    showWriteWarning({ ...warning, code: "RECORDING_DELAYED" });
    const shown = lastToast();
    assert.equal(shown.type, "info");
    assert.equal(shown.title, "Saved to Acme.");
    assert.equal(shown.duration, undefined);
  });

  test("field values that weren't kept stay until dismissed", () => {
    showWriteWarning({ ...warning, code: "VALUES_NOT_KEPT" });
    const shown = lastToast();
    assert.equal(shown.type, "warning");
    assert.equal(shown.duration, Number.POSITIVE_INFINITY);
    assert.equal(shown.closeButton, true);
  });

  test("nothing without a warning", () => {
    const before = toast.getHistory().length;
    showWriteWarning();
    assert.equal(toast.getHistory().length, before);
  });
});

describe("showWriteError", () => {
  test("a write whose outcome is unknown stays until dismissed, naming what to check", () => {
    const message =
      "Couldn't confirm the change reached Acme. Check record 7 before making the change again.";
    showWriteError(new ORPCError("OUTCOME_UNKNOWN", { data: { recordIds: ["7"] }, message }));
    const shown = lastToast();
    assert.equal(shown.type, "error");
    assert.equal(shown.title, message);
    assert.equal(shown.duration, Number.POSITIVE_INFINITY);
  });

  test("any other failure is a plain error toast", () => {
    showWriteError(new Error("Couldn't save."));
    const shown = lastToast();
    assert.equal(shown.type, "error");
    assert.equal(shown.duration, undefined);
  });
});
