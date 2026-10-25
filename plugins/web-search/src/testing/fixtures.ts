import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";

/** A writable, visible text attribute; override what the test is about. */
export const makeAttribute = (overrides: Partial<Attribute> & { slug: string }): Attribute => ({
  columnName: overrides.slug,
  config: {},
  description: null,
  drift: "ok",
  id: `attr-${overrides.slug}`,
  isArray: false,
  isHidden: false,
  isNullable: true,
  isPrimaryKey: false,
  isReadOnly: false,
  isSystem: false,
  label: overrides.slug,
  objectId: "object-1",
  pgType: "text",
  position: 0,
  storage: "column",
  type: "text",
  ...overrides,
});

export const makeObject = (overrides: Partial<CrmObject> = {}): CrmObject => ({
  approxRows: 0,
  canDelete: true,
  canInsert: true,
  canUpdate: true,
  color: null,
  dataSourceId: "source-1",
  description: null,
  icon: "building",
  id: "object-1",
  labelAttributeId: "attr-name",
  labelPlural: "Companies",
  labelSingular: "Company",
  origin: "managed",
  position: 0,
  primaryKey: ["id"],
  slug: "companies",
  sourceSchema: "ws_1",
  sourceTable: "companies",
  ...overrides,
});
