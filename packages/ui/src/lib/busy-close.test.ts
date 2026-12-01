import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { busyClose } from "./busy-close.ts";

const closes = (busy: boolean) => {
  const closed: string[] = [];

  const close = busyClose({
    busy,
    onClose: () => {
      closed.push("closed");
    },
  });

  return { close, closed };
};

describe("a dialog that saves", () => {
  test("closes while idle", () => {
    const { close, closed } = closes(false);
    close.root.onOpenChange(false);
    close.cancel();
    assert.deepEqual(closed, ["closed", "closed"]);
    assert.equal(close.closeDisabled, false);
    assert.equal(close.content.showCloseButton, true);
  });

  test("refuses every close while its save is out", () => {
    const { close, closed } = closes(true);
    close.root.onOpenChange(false);
    close.cancel();
    assert.deepEqual(closed, []);
    assert.equal(close.closeDisabled, true);
    assert.equal(close.content.showCloseButton, false);
  });

  test("takes no close from a request to open", () => {
    const { close, closed } = closes(false);
    close.root.onOpenChange(true);
    assert.deepEqual(closed, []);
  });
});
