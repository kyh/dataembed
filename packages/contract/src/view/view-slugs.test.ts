import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { viewCommonConfigSchema } from "./view-schema.ts";
import { viewConfigWithSlugs } from "./view-slugs.ts";

const slugs = new Map([
  ["address-id", "address"],
  ["company-id", "company"],
  ["industry-id", "industry"],
]);

describe("viewConfigWithSlugs", () => {
  it("keeps the whole condition: a json path, and a related field by its slug", () => {
    const config = viewCommonConfigSchema.parse({
      filter: {
        conditions: [
          { field: "address-id", operator: "eq", path: ["city"], value: "Berlin" },
          { field: "company-id", operator: "eq", related: "industry-id", value: "software" },
        ],
        join: "and",
      },
    });

    assert.deepEqual(viewConfigWithSlugs(config, slugs).filter.conditions, [
      { field: "address", operator: "eq", path: ["city"], value: "Berlin" },
      { field: "company", operator: "eq", related: "industry", value: "software" },
    ]);
  });
});
