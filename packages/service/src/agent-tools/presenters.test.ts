// Must stay the first import: env.ts reads the environment once, when first loaded.
import "../testing/test-env";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { attributeRef } from "@repo/contract/crm/attribute-ref";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { Layout, LayoutContributionInfo } from "@repo/contract/layout/layout-schema";
import { z } from "zod";

import { presentLayout } from "./presenters";

/** How agents read results, without a database. */

const fieldsSchema = jsonObjectSchema.parse(
  z.toJSONSchema(z.object({ attributes: z.array(attributeRef()).default([]) }), { io: "input" }),
);

const contribution = (
  id: string,
  title: string,
  optionsSchema: LayoutContributionInfo["optionsSchema"] = null,
): LayoutContributionInfo => ({
  default: { order: 10, placed: true, slot: "record.aside" },
  description: null,
  icon: "list",
  id,
  optionsSchema,
  plugin: { id: "core-record", name: "Record page", tier: "core" },
  rank: 2,
  state: "available",
  title,
});

const LAYOUT: Layout = {
  contributions: [
    contribution("core-record/fields", "Fields", fieldsSchema),
    contribution("core-record/related", "Related records"),
    { ...contribution("ai-enrich/evidence", "AI evidence"), state: "plugin_off" },
  ],
  diagnostics: [],
  layers: {
    everyone: { customized: true, doc: { items: {}, order: {} }, revision: 3 },
    me: { customized: true, doc: { items: {}, order: {} }, revision: 1 },
  },
  object: { id: "o1", labelPlural: "Companies", slug: "companies" },
  offered: ["ai-enrich/evidence"],
  slots: [
    {
      occupant: null,
      sections: [
        {
          hiddenBy: null,
          icon: "list",
          id: "core-record/fields",
          options: { attributes: ["a1", "a2", "gone"] },
          optionsFrom: "me",
          pluginId: "core-record",
          setBy: "me",
          shown: true,
          state: "available",
          title: "Fields",
        },
        {
          hiddenBy: "everyone",
          icon: "link",
          id: "core-record/related",
          options: {},
          optionsFrom: "default",
          pluginId: "core-record",
          setBy: "everyone",
          shown: false,
          state: "available",
          title: "Related records",
        },
      ],
      slot: "record.aside",
    },
    { occupant: null, sections: [], slot: "record.tabs" },
  ],
  surface: "record",
};

const SLUGS = new Map([
  ["a1", "name"],
  ["a2", "stage"],
]);

describe("presenters", () => {
  test("a layout is compact: slugs for attributes, who hid what, whose options, the schemas", () => {
    assert.deepEqual(presentLayout(LAYOUT, SLUGS), {
      diagnostics: [],
      object: "companies",
      offered: [{ id: "ai-enrich/evidence", title: "AI evidence" }],
      optionsSchemas: { "core-record/fields": fieldsSchema },
      revisions: { everyone: 3, me: 1 },
      slots: {
        "record.aside": [
          {
            id: "core-record/fields",
            // An id no attribute has any more stays as it is.
            options: { attributes: ["name", "stage", "gone"] },
            optionsFrom: "me",
            title: "Fields",
          },
          {
            hidden: true,
            hiddenBy: "everyone",
            id: "core-record/related",
            options: {},
            optionsFrom: "default",
            title: "Related records",
          },
        ],
        "record.tabs": [],
      },
      surface: "record",
    });
  });
});
