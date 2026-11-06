import { attributeRef } from "@repo/contract/crm/attribute-ref";
import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

/** A board's options: the select field whose options are its columns, and which columns show. */
export const boardOptions = z.object({
  // Required (never defaulted): view-type options may require fields, which NewViewDialog and
  // agents supply.
  groupBy: attributeRef({ types: ["select"] }).describe(
    "The select field whose options are the board's columns",
  ),
  hiddenGroups: z
    .array(z.string().min(1).max(200).nullable())
    .max(100)
    .default([])
    .describe("Columns to hide, by option value; null hides the No <field> column"),
  hideEmptyGroups: z.boolean().default(false).describe("Hide columns with no cards"),
});
export type BoardOptions = z.output<typeof boardOptions>;

export const manifest = definePluginManifest({
  category: "views",
  contributes: {
    viewTypes: [
      {
        description:
          "Cards in columns by a select field (options.groupBy); moving a card sets that field.",
        icon: "square-kanban",
        id: "board",
        options: boardOptions,
        title: "Board",
        when: { attributeTypes: ["select"] },
      },
    ],
  },
  description:
    "Records as cards in columns, one per option of a select field; drag a card to change it.",
  icon: "square-kanban",
  id: "kanban",
  name: "Board views",
  tier: "default",
});
