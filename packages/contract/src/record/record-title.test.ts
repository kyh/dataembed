import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Attribute } from "../crm/attribute-schema";
import type { JsonValue } from "../crm/value-schema";
import type { CrmObject } from "../object/object-schema";
import { recordTitle } from "./record-title";

const NAME: Attribute = {
  columnName: "name",
  config: {},
  description: null,
  drift: "ok",
  filterVariant: "text",
  hasDefault: false,
  id: "attr-name",
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  label: "Name",
  objectId: "object-deals",
  position: 1,
  slug: "name",
  sortable: true,
  sourceType: "text",
  type: "text",
  writable: { create: true, update: true },
};

const DEALS: CrmObject = {
  approxRows: null,
  color: null,
  dataSourceId: "source-1",
  description: null,
  icon: "handshake",
  id: "object-deals",
  isHidden: false,
  labelAttributeId: NAME.id,
  labelPlural: "Deals",
  labelSingular: "Deal",
  missing: false,
  position: 2,
  primaryKey: ["id"],
  slug: "deals",
  sourceSchema: "ws_test",
  sourceTable: "deals",
  writeAccess: { delete: { allowed: true }, insert: { allowed: true }, update: { allowed: true } },
};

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
