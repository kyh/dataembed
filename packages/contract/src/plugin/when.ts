/**
 * Where a contribution is offered: a record-slot panel or a view type that only makes sense for
 * objects with an attribute of some type (an AI evidence tab, a board grouped by a select field).
 */

/** UI availability only: authorization stays in access meta and PluginContext. */
export interface ContributionWhen {
  /** Full field-type ids (non-empty); offered only on objects with an attribute of one of them. */
  attributeTypes?: readonly string[];
}

export interface WhenFacts {
  /** Every attribute type the object has, hidden ones included. */
  attributeTypes: ReadonlySet<string>;
}

export const whenFactsOf = (attributes: readonly { type: string }[]): WhenFacts => ({
  attributeTypes: new Set(attributes.map((attribute) => attribute.type)),
});

export const whenHolds = (when: ContributionWhen | undefined, facts: WhenFacts): boolean =>
  when?.attributeTypes === undefined ||
  when.attributeTypes.some((type) => facts.attributeTypes.has(type));
