import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { FormatValue } from "@repo/contract/record/aggregate-series";
import { makeField } from "@repo/plugin-sdk/testing";

import { measureText, NO_VALUE } from "./measure-text.ts";

const AMOUNT = makeField({ label: "Amount", slug: "amount", type: "number" });
const format: FormatValue = (field, value) => `${field.label} ${JSON.stringify(value)}`;

describe("a measure as text", () => {
  test("a sum of nothing is 0, as its field shows it; an average of nothing has no value", () => {
    assert.equal(
      measureText({ field: "amount", fn: "sum" }, [AMOUNT], null, format),
      format(AMOUNT, 0),
    );
    assert.equal(measureText({ field: "amount", fn: "avg" }, [AMOUNT], null, format), NO_VALUE);
    assert.equal(measureText({ field: "amount", fn: "max" }, [AMOUNT], null, format), NO_VALUE);
  });
});
