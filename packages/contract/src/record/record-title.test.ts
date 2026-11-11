import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Attribute } from "../crm/attribute-schema";
import { makeAttribute, makeObject } from "../crm/crm.fixture";
import type { JsonValue } from "../crm/value-schema";
import { recordTitle } from "./record-title";

const NAME = makeAttribute({ label: "Name", slug: "name" });
const DEALS = makeObject({ labelPlural: "Deals", labelSingular: "Deal" });

/** A formatter like the app's: the value as text, nothing for an empty one. */
const format = (_attribute: Attribute, value: JsonValue | undefined) => String(value ?? "").trim();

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
      recordTitle({ ...DEALS, labelAttributeId: null }, [NAME], { [NAME.id]: "Acme" }, format),
      "Untitled deal",
    );
  });
});
