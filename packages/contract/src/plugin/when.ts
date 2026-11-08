/**
 * Where a contribution is offered: a record-slot panel or a view type that only makes sense for
 * some objects (an AI evidence tab, a board grouped by a select field, a workspace's pipeline
 * chart on its deals).
 */
import { z } from "zod";

import { slugSchema } from "../object/object-schema";
import { typeIdSchema } from "./type-id";

/** UI availability only: authorization stays in access meta and PluginContext. */
export interface ContributionWhen {
  /** Full field-type ids (non-empty); offered only on objects with an attribute of one of them. */
  attributeTypes?: readonly string[];
  /** Object slugs (non-empty); offered only on those objects. */
  objects?: readonly string[];
}

// Annotated, not inferred: a bundled manifest's `const` declarations are readonly arrays.
export const contributionWhenSchema: z.ZodType<ContributionWhen, ContributionWhen> = z
  .strictObject({
    attributeTypes: z
      .array(typeIdSchema)
      .min(1)
      .max(20)
      .optional()
      .describe("Shown only on objects with a field of one of these types (select, kanban/board)"),
    objects: z
      .array(slugSchema)
      .min(1)
      .max(20)
      .optional()
      .describe("Shown only on these objects, by slug (deals)"),
  })
  .describe("Where the panel shows: every condition given must hold");

export interface WhenFacts {
  /** Every attribute type the object has, hidden ones included. */
  attributeTypes: ReadonlySet<string>;
  /** The object's slug; null off a record page. */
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
