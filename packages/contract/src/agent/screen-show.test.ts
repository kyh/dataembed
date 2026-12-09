import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { screenFilterOf, screenSelectionOf, screenShowHref, screenShowOf } from "./screen-show.ts";

const hrefOf = (input: Parameters<typeof screenShowOf>[0]) => {
  const read = screenShowOf(input);
  assert.ok(read.ok, read.ok ? "" : read.message);

  return screenShowHref("acme-x1y2z3", read.show);
};

const messageOf = (input: Parameters<typeof screenShowOf>[0]) => {
  const read = screenShowOf(input);

  return read.ok ? null : read.message;
};

describe("screen_show", () => {
  test("opens a record, an object or a plugin page", () => {
    assert.equal(hrefOf({ object: "deals" }), "/acme-x1y2z3/objects/deals");
    assert.equal(hrefOf({ object: "deals", recordId: "42" }), "/acme-x1y2z3/objects/deals/42");
    assert.equal(
      hrefOf({ page: "ws-sales/account", params: { company: "7" } }),
      "/acme-x1y2z3/pages/ws-sales/account?company=7",
    );
  });

  test("ticks records and shows a filter through the object's URL, which its page reads back", () => {
    const select = new URL(hrefOf({ object: "deals", recordIds: ["1", "2"] }), "https://x.test");
    assert.deepEqual(screenSelectionOf(select.searchParams.get("select")), ["1", "2"]);

    const filter = { conditions: [{ field: "stage", operator: "eq", value: "won" }], join: "and" };
    const filtered = new URL(hrefOf({ filter, object: "deals" }), "https://x.test");
    assert.deepEqual(screenFilterOf(filtered.searchParams.get("filter")), filter);
    assert.equal(screenFilterOf("{not json"), null);
    assert.deepEqual(screenSelectionOf(null), []);
  });

  test("names what's wrong with an input it can't show", () => {
    assert.equal(messageOf({}), "Name an object, or a page, but not both.");
    assert.equal(
      messageOf({ object: "deals", page: "ws-a/b" }),
      "Name an object, or a page, but not both.",
    );
    assert.equal(
      messageOf({ object: "deals", recordId: "1", recordIds: ["1"] }),
      "Give at most one of recordId, recordIds and filter.",
    );
    assert.equal(messageOf({ page: "review" }), "page is <pluginId>/<pageId>.");
    assert.equal(messageOf({ object: "Deals!" }), "Deals! isn't an object's slug.");
    assert.match(
      messageOf({ filter: { conditions: "x" }, object: "deals" }) ?? "",
      /^filter isn't/u,
    );
  });
});
