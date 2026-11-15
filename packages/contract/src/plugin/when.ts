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

// Annotated, not inferred: a bundled manifest's `const` declarations are readonly arrays.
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
): WhenFacts => ({
  attributeTypes: new Set(attributes.map((attribute) => attribute.type)),
  objectSlug: object?.slug ?? null,
});

export const whenHolds = (when: ContributionWhen | undefined, facts: WhenFacts): boolean =>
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
): ContributionState => {
  if (!contribution.on) {
    return "plugin_off";
  }
  return whenHolds(contribution.when, facts) ? "available" : "not_applicable";
};
