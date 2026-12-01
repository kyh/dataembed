import type { CrmObject } from "./object-schema.ts";

/** `object-1` (Companies), labelled by `makeField({ slug: "name" })`; override what the test needs. */
export const makeObject = (overrides: Partial<CrmObject> = {}) =>
  ({
    approxRecords: null,
    dataSourceId: "source-1",
    description: null,
    icon: "building",
    id: "object-1",
    hidden: false,
    labelFieldId: "field-name",
    labelPlural: "Companies",
    labelSingular: "Company",
    missing: false,
    position: 0,
    keyColumns: ["id"],
    slug: "companies",
    sourceSchema: "ws_test",
    sourceTable: "companies",
    takesColumns: true,
    writeAccess: {
      create: { allowed: true },
      delete: { allowed: true },
      update: { allowed: true },
    },
    ...overrides,
  }) satisfies CrmObject;
