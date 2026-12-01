import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { inferColumns, inferType } from "./infer-types.ts";

describe("inferring a new table's columns", () => {
  test("a column is the most specific type every value fits; blanks fit any", () => {
    assert.equal(inferType(["true", "", "false"]), "checkbox");
    assert.equal(inferType(["12", "-0.5", "1e3"]), "number");
    assert.equal(inferType(["00123", "4"]), "text", "a leading zero would be lost as a number");
    assert.equal(inferType(["2025-01-31", "2024-02-29"]), "date");
    assert.equal(inferType(["2025-01-31T09:30:00Z"]), "timestamp");
    assert.equal(inferType(["ann@example.com"]), "email");
    assert.equal(inferType(["https://acme.com/pricing"]), "url");
    assert.equal(inferType(["12", "twelve"]), "text");
    assert.equal(inferType(["line one\nline two"]), "long_text");
    assert.equal(inferType(["", " "]), "text");
  });

  test("names come from headers, kept apart from the new table's own columns and each other", () => {
    const columns = inferColumns({
      headers: ["ID", "Deal name", "deal-name", "Column 4", "Created at"],
      rows: [["7", "Acme", "x", "y", "2025-01-31"]],
    });

    assert.deepEqual(
      columns.map(({ label, name, type }) => ({ label, name, type })),
      [
        { label: "ID", name: "source_id", type: "number" },
        { label: "Deal name", name: "deal_name", type: "text" },
        { label: "deal-name", name: "deal_name_2", type: "text" },
        { label: "Column 4", name: "column_4", type: "text" },
        { label: "Created at", name: "source_created_at", type: "date" },
      ],
    );
  });
});
