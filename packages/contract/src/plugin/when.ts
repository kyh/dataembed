import { z } from "zod";

import { attributeTypeSchema } from "../crm/attribute-schema";
import { slugSchema } from "../object/object-schema";

/** UI availability only: authorization stays in access meta and PluginContext. */
export interface ContributionWhen {
  /** Field types (non-empty): offered only on objects with a field of one of them. */
  attributeTypes?: readonly string[];
  /** Object slugs (non-empty): offered only on those objects. */
  objects?: readonly string[];
}

export const contributionWhenSchema: z.ZodType<ContributionWhen, ContributionWhen> = z
  .strictObject({
    attributeTypes: z
      .array(attributeTypeSchema)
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
  attributeTypes: z.array(z.string()).optional(),
  objects: z.array(z.string()).optional(),
});

export interface WhenFacts {
  /** Hidden ones included. */
  attributeTypes: ReadonlySet<string>;
  objectSlug: string | null;
}

export const whenFactsOf = (
  object: { slug: string } | null,
  attributes: readonly { type: string }[],
) =>
  ({
    attributeTypes: new Set(attributes.map((attribute) => attribute.type)),
    objectSlug: object?.slug ?? null,
  }) satisfies WhenFacts;

export const whenHolds = (when: ContributionWhen | undefined, facts: WhenFacts) =>
  (when?.attributeTypes === undefined ||
    when.attributeTypes.some((type) => facts.attributeTypes.has(type))) &&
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
