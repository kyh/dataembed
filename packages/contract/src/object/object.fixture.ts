import type { CrmObject } from "./object-schema";

/** `object-1` (Companies), labelled by `makeAttribute({ slug: "name" })`; override what the test needs. */
export const makeObject = (overrides: Partial<CrmObject> = {}) =>
  ({
    approxRows: null,
    dataSourceId: "source-1",
    description: null,
    icon: "building",
    id: "object-1",
    hidden: false,
    labelAttributeId: "attr-name",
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
      delete: { allowed: true },
      insert: { allowed: true },
      update: { allowed: true },
    },
    ...overrides,
  }) satisfies CrmObject;
