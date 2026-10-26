import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { StaleTabNotice } from "@/orpc/stale-tab-guard";

import { staleTabNoticeMessage } from "./stale-tab-notice-message";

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

  test("another tab switched workspaces", () => {
    assert.deepEqual(staleTabNoticeMessage(notice(), [own, shared]), {
      text: "Another tab switched to Own, so this tab did too.",
      tone: "info",
    });
  });

  test("a lost change is mentioned", () => {
    assert.deepEqual(staleTabNoticeMessage(notice({ lostChange: true }), [own]), {
      text: "You no longer have access to Shared. You're now in Own. Your last change wasn't saved.",
      tone: "warning",
    });
    assert.deepEqual(staleTabNoticeMessage(notice({ lostChange: true }), [own, shared]), {
      text: "Another tab switched to Own, so this tab did too. Your last change wasn't saved.",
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
