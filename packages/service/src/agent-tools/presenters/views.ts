/** The views tools' presenters: a view as it resolves, attributes by slug, with its link. */
import { presentAttributeRefs } from "@repo/contract/crm/attribute-ref";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { columnPath } from "@repo/contract/crm/view-layer";
import type { View, ViewConfig } from "@repo/contract/crm/view-schema";
import {
  createViewInput,
  saveViewForEveryoneInput,
  updateViewInput,
} from "@repo/contract/crm/view-schema";
import { keyOf } from "@repo/contract/layer/layers";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { objectHref } from "@repo/contract/workspace/workspace-paths";
import { call } from "@orpc/server";

import { getPluginRegistry } from "../../plugins/registry";
import { appRouter } from "../../root-router";
import type { RecordLinks } from "../compact";
import type { Presenters, PresentView } from "./presenter";
import { answerWithIndex, presenter, toJson } from "./presenter";

/** Layer paths as agents name them: a `column:` path's attribute by slug. */
const presentLayerPaths = (paths: readonly string[], slugs: ReadonlyMap<string, string>) =>
  paths.map((path) => {
    const column = keyOf(path, "column");
    return column === null ? path : columnPath(slugs.get(column) ?? column);
  });

/** A view's shared config with attributes named by slug, as `views_update` takes it back. */
const presentViewConfig = (config: ViewConfig, slugs: ReadonlyMap<string, string>) => {
  const slug = (attributeId: string) => slugs.get(attributeId) ?? attributeId;
  return toJson({
    columns: config.columns.map((column) => ({ ...column, attributeId: slug(column.attributeId) })),
    filter: {
      conditions: config.filter.conditions.map((condition) => ({
        attributeId: slug(condition.attributeId),
        operator: condition.operator,
        value: condition.value,
      })),
      join: config.filter.join,
    },
    rowHeight: config.rowHeight,
    sorts: config.sorts.map((sort) => ({
      attributeId: slug(sort.attributeId),
      direction: sort.direction,
    })),
  });
};

/**
 * A view as agents use it, as it resolves for the person they act for: its type (with `typeState`
 * only when the type can't show, so it shows as a table), its shared config and its type's options
 * with attributes by slug, the parts that are the person's own (`mine`, only when there are any),
 * and its link in the app.
 */
export const presentView = (
  view: View,
  {
    links,
    object,
    slugs,
  }: { links: RecordLinks; object: Pick<CrmObject, "slug">; slugs: ReadonlyMap<string, string> },
): JsonObject => {
  const refs = getPluginRegistry().viewTypes.get(view.type)?.attributeRefs ?? new Map();
  const presented: JsonObject = {
    config: presentViewConfig(view.config, slugs),
    id: view.id,
    name: view.name,
    options: presentAttributeRefs(view.config.options[view.type] ?? {}, refs, (id) =>
      slugs.get(id),
    ),
    type: view.type,
    url: `${links.origin}${objectHref(links.workspace, object.slug)}?view=${view.id}`,
  };
  if (view.mine.length > 0) {
    presented.mine = presentLayerPaths(view.mine, slugs);
  }
  if (view.typeState !== "available") {
    presented.typeState = view.typeState;
  }
  return presented;
};

/**
 * A view a views write answered, presented with its object's slugs, and the entries it logged
 * (`activityIds`, what activity_undo takes).
 */
const presentAnsweredView = async (
  answer: Promise<{ activityIds: string[]; view: View }>,
  presentFor: PresentView,
  object: string,
): Promise<JsonValue> => {
  const { index, result } = await answerWithIndex(answer, presentFor, object);
  return {
    activityIds: result.activityIds,
    view: presentView(result.view, { links: presentFor, object: index.object, slugs: index.slugs }),
  };
};

export const viewPresenters = {
  "views.create": presenter(createViewInput, (input, { context, view }) =>
    presentAnsweredView(call(appRouter.views.create, input, { context }), view, input.object),
  ),
  "views.saveForEveryone": presenter(saveViewForEveryoneInput, (input, { context, view }) =>
    presentAnsweredView(
      call(appRouter.views.saveForEveryone, input, { context }),
      view,
      input.object,
    ),
  ),
  "views.update": presenter(updateViewInput, (input, { context, view }) =>
    presentAnsweredView(call(appRouter.views.update, input, { context }), view, input.object),
  ),
} satisfies Presenters;
