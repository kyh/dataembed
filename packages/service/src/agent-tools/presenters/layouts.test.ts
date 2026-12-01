import "../../testing/test-env.ts";

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { fieldRef } from "@repo/contract/field/field-ref";
import type { Layout, LayoutContributionSummary } from "@repo/contract/layout/layout-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import { z } from "zod";

import { presentLayout } from "./layouts.ts";

const fieldsSchema = jsonObjectSchema.parse(
  z.toJSONSchema(z.object({ fields: z.array(fieldRef()).default([]) }), { io: "input" }),
);

const contribution = (
  id: string,
  title: string,
  optionsSchema: LayoutContributionSummary["optionsSchema"] = null,
) =>
  ({
    default: { order: 10, placed: true, place: "record.side" },
    description: null,
    icon: "list",
    id,
    optionsSchema,
    plugin: { id: "core-record", name: "Record page", origin: "bundled", tier: "core" },
    rank: 2,
    state: "available",
    title,
  }) satisfies LayoutContributionSummary;

const LAYOUT: Layout = {
  contributions: [
    contribution("core-record/fields", "Fields", fieldsSchema),
    contribution("core-record/related", "Related records"),
    { ...contribution("example/notes", "Notes"), state: "plugin_off" },
  ],
  diagnostics: [],
  layers: {
    everyone: { customized: true, doc: { items: {}, order: {} } },
    me: { customized: true, doc: { items: {}, order: {} } },
  },
  object: { id: "o1", labelPlural: "Companies", slug: "companies" },
  offered: ["example/notes"],
  places: [
    {
      occupant: null,
      sections: [
        {
          hiddenBy: null,
          icon: "list",
          id: "core-record/fields",
          options: { fields: ["a1", "a2", "gone"] },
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
      place: "record.side",
    },
    { occupant: null, sections: [], place: "record.tabs" },
  ],
  surface: "record",
  template: null,
  templates: [],
  theme: null,
  themes: [],
};

const SLUGS = new Map([
  ["a1", "name"],
  ["a2", "stage"],
]);

describe("presenters", () => {
  test("a layout is compact: slugs for fields, who hid what, whose options, the schemas", () => {
    assert.deepEqual(presentLayout(LAYOUT, SLUGS), {
      customized: { everyone: true, me: true },
      diagnostics: [],
      object: "companies",
      offered: [{ id: "example/notes", title: "Notes" }],
      optionsSchemas: { "core-record/fields": fieldsSchema },
      places: {
        "record.side": [
          {
            id: "core-record/fields",
            options: { fields: ["name", "stage", "gone"] },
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
