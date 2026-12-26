import { fieldRef } from "@repo/contract/field/field-ref";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

const fieldsOptions = z.object({
  fields: z
    .array(fieldRef())
    .max(200)
    .default([])
    .meta({ title: "Fields to show, in order (none: every visible field)" }),
});

export type FieldsOptions = z.output<typeof fieldsOptions>;

export const manifest = definePluginManifest({
  category: "views",
  contributes: {
    panels: [
      {
        default: { order: 10 },
        description: "The record's fields, each editable where it may be written.",
        icon: "list",
        id: "fields",
        options: fieldsOptions,
        place: "record.side",
        title: "Fields",
      },
      {
        default: { order: 20 },
        description: "Records on other objects that link to this one, by the field that links.",
        icon: "link",
        id: "related",
        place: "record.side",
        title: "Related records",
      },
      {
        default: { order: 10 },
        description: "The record's history (created, changed, filled, noted) and a box for notes.",
        icon: "activity",
        id: "activity",
        membersOnly: true,
        place: "record.tabs",
        title: "Activity",
      },
    ],
  },
  description: "A record's page: its fields, related records and activity.",
  icon: "file-text",
  id: "core-record",
  name: "Record page",
  tier: "core",
});
