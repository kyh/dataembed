import { z } from "zod";

import { fieldTypeSchema } from "../field/field-schema.ts";
import { slugSchema } from "../object/object-schema.ts";

/** UI availability only: authorization stays in access meta and PluginContext. */
export interface ContributionWhen {
  /** Field types (non-empty): offered only on objects with a field of one of them. */
  fieldTypes?: readonly string[];
  /** Object slugs (non-empty): offered only on those objects. */
  objects?: readonly string[];
}

export const contributionWhenSchema: z.ZodType<ContributionWhen, ContributionWhen> = z
  .strictObject({
    fieldTypes: z
      .array(fieldTypeSchema)
      .min(1)
      .max(20)
      .optional()
      .describe("Shown only on objects with a field of one of these types (select, date)"),
    objects: z
      .array(slugSchema)
      .min(1)
      .max(20)
      .optional()
      .describe("Shown only on these objects, by slug (deals)"),
  })
  .describe("Where the panel shows: every condition given must hold");

/** A stored condition is read as written: a type this build lacks matches no field, the rest still do. */
export const storedWhenSchema = z.object({
  fieldTypes: z.array(z.string()).optional(),
  objects: z.array(z.string()).optional(),
});

export interface WhenFacts {
  /** Hidden ones included. */
  fieldTypes: ReadonlySet<string>;
  objectSlug: string | null;
}

export const whenFactsOf = (object: { slug: string } | null, fields: readonly { type: string }[]) =>
  ({
    fieldTypes: new Set(fields.map((field) => field.type)),
    objectSlug: object?.slug ?? null,
  }) satisfies WhenFacts;

export const whenHolds = (when: ContributionWhen | undefined, facts: WhenFacts) =>
  (when?.fieldTypes === undefined || when.fieldTypes.some((type) => facts.fieldTypes.has(type))) &&
  (when?.objects === undefined ||
    (facts.objectSlug !== null && when.objects.includes(facts.objectSlug)));

export const contributionStateSchema = z.enum(["available", "plugin_off", "not_applicable"]);

export type ContributionState = z.infer<typeof contributionStateSchema>;

/** A plugin that is off wins over `when`. */
export const contributionStateOf = (
  contribution: { on: boolean; when: ContributionWhen | undefined },
  facts: WhenFacts,
) => {
  if (!contribution.on) {
    return "plugin_off" satisfies ContributionState;
  }

  return (
    whenHolds(contribution.when, facts) ? "available" : "not_applicable"
  ) satisfies ContributionState;
};
