import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { checkNotice, createNoticeGate } from "./notices.ts";

const notice = {
  body: "Claude asks to delete 3 deals",
  tag: "approval:1",
  title: "Approval waiting",
};

describe("the notices the shell shows", () => {
  test("takes plain text in its limits", () => {
    assert.equal(checkNotice(notice), null);
    assert.equal(checkNotice({ ...notice, body: "two\nlines" }), null);
  });

  test("refuses empty, long or control text", () => {
    for (const broken of [
      { ...notice, title: " " },
      { ...notice, title: "t".repeat(121) },
      { ...notice, body: "b".repeat(401) },
      { ...notice, body: "a\u0007bell" },
      { ...notice, tag: "" },
      { ...notice, tag: "t".repeat(201) },
    ]) {
      assert.equal(checkNotice(broken)?.status, "refused", JSON.stringify(broken));
    }
  });

  test("shows a tag once for 25 hours", () => {
    const admit = createNoticeGate();

    assert.equal(admit("a", 0), null);
    assert.deepEqual(admit("a", 1000), { status: "duplicate" });
    assert.equal(admit("a", 25 * 60 * 60 * 1000 + 1), null);
  });

  test("shows five a minute, and counts a throttled tag as asked", () => {
    const admit = createNoticeGate();

    for (const tag of ["1", "2", "3", "4", "5"]) {
      assert.equal(admit(tag, 0), null);
    }

    assert.deepEqual(admit("6", 1), { status: "throttled" });
    assert.deepEqual(admit("6", 60_001), { status: "duplicate" });
    assert.equal(admit("7", 60_001), null);
  });
});
