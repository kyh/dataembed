/** The layouts tools' presenters: a page layout's slots and sections, attributes by slug. */
import {
  attributeRefFieldsOfJsonSchema,
  presentAttributeRefs,
} from "@repo/contract/crm/attribute-ref";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { Layout, ResolvedSection } from "@repo/contract/layout/layout-schema";
import {
  layoutTargetInput,
  saveLayoutForEveryoneInput,
  updateLayoutInput,
} from "@repo/contract/layout/layout-schema";
import { call } from "@orpc/server";

import { appRouter } from "../../root-router";
import { openObjectIndex } from "../object-index";
import type { Presenters, PresentView } from "./presenter";
import { presenter, toJson } from "./presenter";

/**
 * A page layout as an agent reads it: each slot's sections in order (id, title, options with
 * attributes by slug, whose options apply, and when not shown, who hid it or why it can't show),
 * the sections that can be added, each section's options schema, whether each layer changes
 * anything (`customized`) and the diagnostics. `slugs` names a record page's attributes by id.
 */
export const presentLayout = (layout: Layout, slugs: ReadonlyMap<string, string>): JsonObject => {
  const slugOf = (id: string) => slugs.get(id);
  const contributions = new Map(
    layout.contributions.map((contribution) => [contribution.id, contribution]),
  );
  const presentSection = (section: ResolvedSection): JsonObject => {
    const schema = contributions.get(section.id)?.optionsSchema ?? null;
    const fields = schema === null ? new Map() : attributeRefFieldsOfJsonSchema(schema);
    const presented: JsonObject = {
      id: section.id,
      options: presentAttributeRefs(section.options, fields, slugOf),
      optionsFrom: section.optionsFrom,
      title: section.title,
    };
    if (section.hiddenBy !== null) {
      presented.hidden = true;
      presented.hiddenBy = section.hiddenBy;
    }
    if (section.state !== "available") {
      presented.state = section.state;
    }
    return presented;
  };
  return {
    customized: {
      everyone: layout.layers.everyone.customized,
      me: layout.layers.me.customized,
    },
    diagnostics: toJson(layout.diagnostics),
    object: layout.object?.slug ?? null,
    offered: layout.offered.map((id) => ({ id, title: contributions.get(id)?.title ?? id })),
    optionsSchemas: Object.fromEntries(
      layout.contributions.flatMap((contribution) =>
        contribution.optionsSchema === null ? [] : [[contribution.id, contribution.optionsSchema]],
      ),
    ),
    slots: Object.fromEntries(
      layout.slots.map((slot) => [slot.slot, slot.sections.map(presentSection)]),
    ),
    surface: layout.surface,
  };
};

/** A layout procedure's answer, presented, with a record page's attributes by slug. */
const presentLayoutOf = async (
  { layout }: { layout: Layout },
  { organizationId }: PresentView,
): Promise<JsonObject> => {
  if (layout.object === null) {
    return presentLayout(layout, new Map());
  }
  const index = await openObjectIndex(organizationId, layout.object.id);
  return presentLayout(layout, index.slugs);
};

/** A layout write's answer (`presentLayoutOf`) with the entries it logged, for activity_undo. */
const presentLayoutWrite = async (
  answer: { activityIds: string[]; layout: Layout },
  presentFor: PresentView,
): Promise<JsonObject> => ({
  ...(await presentLayoutOf(answer, presentFor)),
  activityIds: answer.activityIds,
});

export const layoutPresenters = {
  "layouts.get": presenter(layoutTargetInput, async (input, { context, view }) =>
    presentLayoutOf(await call(appRouter.layouts.get, input, { context }), view),
  ),
  "layouts.saveForEveryone": presenter(
    saveLayoutForEveryoneInput,
    async (input, { context, view }) =>
      presentLayoutWrite(await call(appRouter.layouts.saveForEveryone, input, { context }), view),
  ),
  "layouts.update": presenter(updateLayoutInput, async (input, { context, view }) =>
    presentLayoutWrite(await call(appRouter.layouts.update, input, { context }), view),
  ),
} satisfies Presenters;
