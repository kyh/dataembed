import type { CrmObject } from "../object/object-schema";
import type { Attribute } from "./attribute-schema";

/** A writable, visible text field of `object-1`; override what the test is about. */
export const makeAttribute = (overrides: Partial<Attribute> & { slug: string }) =>
  ({
    columnName: overrides.slug,
    config: {},
    description: null,
    drift: "ok",
    filterVariant: "text",
    hasDefault: false,
    id: `attr-${overrides.slug}`,
    isArray: false,
    isHidden: false,
    isNullable: true,
    isPrimaryKey: false,
    isReadOnly: false,
    label: overrides.slug,
    objectId: "object-1",
    position: 0,
    sortable: true,
    sourceType: "text",
    type: "text",
    writable: { create: true, update: true },
    ...overrides,
  }) satisfies Attribute;

/** `object-1` (Companies), labelled by `makeAttribute({ slug: "name" })`; override what the test needs. */
export const makeObject = (overrides: Partial<CrmObject> = {}) =>
  ({
    approxRows: null,
    dataSourceId: "source-1",
    description: null,
    icon: "building",
    id: "object-1",
    isHidden: false,
    labelAttributeId: "attr-name",
    labelPlural: "Companies",
    labelSingular: "Company",
    missing: false,
    position: 0,
    primaryKey: ["id"],
    slug: "companies",
    sourceSchema: "ws_test",
    sourceTable: "companies",
    takesColumns: true,
    writeAccess: {
      delete: { allowed: true },
      insert: { allowed: true },
      update: { allowed: true },
    },
    ...overrides,
  }) satisfies CrmObject;
