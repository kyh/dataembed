import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { activeTabOf, closeTab, openTab } from "./open-tabs.ts";

const tab = (id: string, title = id) => ({ href: id, id, title });

describe("open tabs", () => {
  test("a page opens its tab once, and a later visit brings it up to date", () => {
    openTab("w1", tab("/w1"));
    openTab("w1", tab("/w1/objects/deals", "Deals"));
    openTab("w1", { href: "/w1/settings/members", id: "/w1/settings", title: "Settings" });
    openTab("w1", { href: "/w1/settings/account", id: "/w1/settings", title: "Settings" });

    assert.equal(closeTab("w1", "/w1/objects/deals")?.href, "/w1/settings/account");
  });

  test("closing a tab hands over to the one after it, else the one before, else none", () => {
    openTab("w2", tab("/a"));
    openTab("w2", tab("/b"));
    openTab("w2", tab("/c"));

    assert.equal(closeTab("w2", "/b")?.id, "/c");
    assert.equal(closeTab("w2", "/c")?.id, "/a");
    assert.equal(closeTab("w2", "/a"), null);
  });

  test("each workspace keeps its own tabs", () => {
    openTab("w3", tab("/x"));
    openTab("w4", tab("/y"));

    assert.equal(closeTab("w3", "/x"), null);
    assert.equal(closeTab("w4", "/y"), null);
  });

  test("a page lights its own tab, else the nearest tab above it, never the workspace's root", () => {
    const tabs = [tab("/w5"), tab("/w5/objects/deals"), tab("/w5/settings")];

    assert.equal(activeTabOf(tabs, "/w5")?.id, "/w5");
    assert.equal(activeTabOf(tabs, "/w5/objects/deals/42")?.id, "/w5/objects/deals");
    assert.equal(activeTabOf(tabs, "/w5/settings/members")?.id, "/w5/settings");
    assert.equal(activeTabOf(tabs, "/w5/sql"), null);
  });
});
