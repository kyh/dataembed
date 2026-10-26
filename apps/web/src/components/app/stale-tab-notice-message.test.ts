import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { StaleTabNotice } from "@/orpc/stale-tab-guard";

import { staleTabNoticeMessage, staleToastDescription } from "./stale-tab-notice-message";

const notice = (overrides: Partial<StaleTabNotice> = {}): StaleTabNotice => ({
  at: 0,
  fromWorkspaceId: "ws-shared",
  fromWorkspaceName: "Shared",
  lostChange: false,
  ...overrides,
});

const own = { current: true, id: "ws-own", name: "Own" };
const shared = { current: false, id: "ws-shared", name: "Shared" };

describe("staleTabNoticeMessage", () => {
  test("removed from the workspace the tab showed", () => {
    assert.deepEqual(staleTabNoticeMessage(notice(), [own]), {
      text: "You no longer have access to Shared. You're now in Own.",
      tone: "warning",
    });
  });

  test("the workspace changed elsewhere", () => {
    assert.deepEqual(staleTabNoticeMessage(notice(), [own, shared]), {
      text: "Your workspace changed to Own in another tab or window, so this tab did too.",
      tone: "info",
    });
  });

  test("a lost change is mentioned", () => {
    assert.deepEqual(staleTabNoticeMessage(notice({ lostChange: true }), [own]), {
      text: "You no longer have access to Shared. You're now in Own. Your last change wasn't saved.",
      tone: "warning",
    });
    assert.deepEqual(staleTabNoticeMessage(notice({ lostChange: true }), [own, shared]), {
      text: "Your workspace changed to Own in another tab or window, so this tab did too. Your last change wasn't saved.",
      tone: "warning",
    });
  });

  test("an unknown name reads as 'that workspace'", () => {
    assert.equal(
      staleTabNoticeMessage(notice({ fromWorkspaceName: null }), [own]).text,
      "You no longer have access to that workspace. You're now in Own.",
    );
  });

  test("back in the same workspace, it only says the tab reloaded", () => {
    assert.equal(
      staleTabNoticeMessage(notice(), [{ ...shared, current: true }]).text,
      "This tab was out of date, so it reloaded.",
    );
  });
});

describe("staleToastDescription", () => {
  test("a refused write says the change wasn't saved, whatever else is on the page", () => {
    for (const unsaved of [null, "open", "typed"] as const) {
      assert.equal(
        staleToastDescription({ lostChange: true, unsaved }),
        "Your last change wasn't saved. Copy anything you typed, then reload.",
      );
    }
  });

  test("typed text: copy it first", () => {
    assert.equal(
      staleToastDescription({ lostChange: false, unsaved: "typed" }),
      "Copy what you typed, then reload.",
    );
  });

  test("only a dialog open, or a page that left once: just reload", () => {
    for (const unsaved of [null, "open"] as const) {
      assert.equal(
        staleToastDescription({ lostChange: false, unsaved }),
        "Reload to see the workspace you're in now.",
      );
    }
  });
});
