import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { ViewConfig } from "@repo/contract/crm/view-schema";

import { changesSavedView, savableConfig, withoutAttribute } from "./view-config";

const KEEP = "00000000-0000-4000-8000-000000000001";
const GONE = "00000000-0000-4000-8000-000000000002";

const config: ViewConfig = {
  columns: [
    { attributeId: KEEP, hidden: false },
    { attributeId: GONE, hidden: false, width: 200 },
  ],
  filter: {
    conditions: [
      { attributeId: GONE, operator: "iLike", value: "x" },
      { attributeId: KEEP, operator: "isNotEmpty", value: "" },
    ],
    join: "and",
  },
  rowHeight: "short",
  search: "ava",
  sorts: [
    { attributeId: GONE, direction: "desc" },
    { attributeId: KEEP, direction: "asc" },
  ],
};

describe("withoutAttribute", () => {
  test("drops a deleted field's column, conditions and sorts", () => {
    assert.deepEqual(withoutAttribute(config, GONE), {
      ...config,
      columns: [{ attributeId: KEEP, hidden: false }],
      filter: {
        conditions: [{ attributeId: KEEP, operator: "isNotEmpty", value: "" }],
        join: "and",
      },
      sorts: [{ attributeId: KEEP, direction: "asc" }],
    });
  });

  test("leaves a config that never mentions the field as it was", () => {
    assert.deepEqual(
      withoutAttribute(withoutAttribute(config, GONE), GONE),
      withoutAttribute(config, GONE),
    );
  });
});

describe("savableConfig", () => {
  test("never saves the search text into the shared view", () => {
    assert.equal(savableConfig(config).search, "");
  });

  test("keeps only complete filter conditions", () => {
    const draft: ViewConfig = {
      ...config,
      filter: {
        conditions: [
          { attributeId: KEEP, operator: "iLike", value: "" },
          { attributeId: KEEP, operator: "iLike", value: "acme" },
        ],
        join: "and",
      },
    };
    assert.deepEqual(savableConfig(draft).filter.conditions, [
      { attributeId: KEEP, operator: "iLike", value: "acme" },
    ]);
  });
});

describe("changesSavedView", () => {
  test("ignores what is never saved: unfinished filter rows, search, key order", () => {
    const draft: ViewConfig = {
      ...config,
      filter: {
        conditions: [
          ...config.filter.conditions,
          { attributeId: KEEP, operator: "iLike", value: "" },
        ],
        join: config.filter.join,
      },
      search: "acme",
    };
    assert.equal(changesSavedView(config, draft), false);
    // Postgres jsonb hands the saved config back with its keys in its own order.
    // oxlint-disable-next-line sort-keys -- the point of the test: the same config, keys reordered
    const reordered: ViewConfig = {
      sorts: config.sorts,
      search: config.search,
      rowHeight: config.rowHeight,
      // oxlint-disable-next-line sort-keys -- reordered on purpose, as above
      filter: { join: config.filter.join, conditions: config.filter.conditions },
      columns: config.columns,
    };
    assert.equal(changesSavedView(config, reordered), false);
  });

  test("sees a real change", () => {
    assert.equal(changesSavedView(config, { ...config, sorts: [] }), true);
    assert.equal(changesSavedView(config, { ...config, rowHeight: "tall" }), true);
  });
});
