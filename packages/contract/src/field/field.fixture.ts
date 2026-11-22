import type { Attribute } from "./field-schema";

/** A writable, visible text field of `object-1`; override what the test is about. */
export const makeAttribute = (overrides: Partial<Attribute> & { slug: string }) =>
  ({
    columnName: overrides.slug,
    config: {},
    description: null,
    missing: false,
    filterVariant: "text",
    hasDefault: false,
    id: `attr-${overrides.slug}`,
    isArray: false,
    hidden: false,
    nullable: true,
    isPrimaryKey: false,
    readOnly: false,
    label: overrides.slug,
    objectId: "object-1",
    position: 0,
    sortable: true,
    sourceType: "text",
    type: "text",
    writable: { create: true, update: true },
    ...overrides,
  }) satisfies Attribute;
