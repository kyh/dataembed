import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Field } from "../field/field-schema.ts";
import { makeField } from "../field/field.fixture.ts";
import { makeObject } from "../object/object.fixture.ts";
import type { JsonValue } from "../value/value-schema.ts";
import { valueText } from "../value/value-text.ts";
import { recordTitle } from "./record-title.ts";

const NAME = makeField({ label: "Name", slug: "name" });
const DEALS = makeObject({ labelPlural: "Deals", labelSingular: "Deal" });

const format = (_field: Field, value: JsonValue | undefined) => valueText(value).trim();

describe("recordTitle", () => {
  test("the label field's value as the formatter writes it", () => {
    assert.equal(
      recordTitle(DEALS, [NAME], { [NAME.id]: " Acme renewal " }, format),
      "Acme renewal",
    );
  });

  test("an empty or missing label reads 'Untitled <object>' wherever a record shows (board cards too)", () => {
    assert.equal(recordTitle(DEALS, [NAME], { [NAME.id]: "" }, format), "Untitled deal");
    assert.equal(recordTitle(DEALS, [NAME], {}, format), "Untitled deal");
    assert.equal(
      recordTitle({ ...DEALS, labelFieldId: null }, [NAME], { [NAME.id]: "Acme" }, format),
      "Untitled deal",
    );
  });
});
