import { attributeRef } from "@repo/contract/crm/attribute-ref";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

/** The Fields section's options: which fields it shows, in which order. */
export const fieldsOptions = z.object({
  attributes: z
    .array(attributeRef())
    .max(200)
    .default([])
    .meta({ title: "Fields to show, in order (none: every visible field)" }),
});
export type FieldsOptions = z.output<typeof fieldsOptions>;

/**
 * The record page as Twenty arranges it (O7): the record's fields, then the records that link to
 * it, in the aside; its activity as the first tab.
 */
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
        slot: "record.aside",
        title: "Fields",
      },
      {
        default: { order: 20 },
        description: "Records on other objects that link to this one, by the field that links.",
        icon: "link",
        id: "related",
        slot: "record.aside",
        title: "Related records",
      },
      {
        default: { order: 10 },
        description: "The record's history (created, changed, filled, noted) and a box for notes.",
        icon: "activity",
        id: "activity",
        slot: "record.tabs",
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
