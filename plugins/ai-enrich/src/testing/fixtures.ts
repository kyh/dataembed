import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";

import { AI_ATTRIBUTE_TYPE } from "../config";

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

/** An `ai-enrich/ai` overlay attribute with the given `config.plugin`. */
export const makeAiAttribute = (slug: string, plugin: JsonObject): Attribute =>
  makeAttribute({
    columnName: null,
    config: { plugin },
    pgType: null,
    slug,
    storage: "overlay",
    type: AI_ATTRIBUTE_TYPE,
  });
