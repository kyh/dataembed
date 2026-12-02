import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { fakeHost, makeField } from "@repo/plugin-sdk/testing";

import { measureText, NO_VALUE } from "./measure-text.ts";

const AMOUNT = makeField({ label: "Amount", slug: "amount", type: "number" });
const { format } = fakeHost().fields;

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
