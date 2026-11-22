import { presentAttributeRefs } from "@repo/contract/crm/attribute-ref";
import { isSqlCondition } from "@repo/contract/crm/sql-condition";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { columnPath } from "@repo/contract/view/view-layer";
import type { View, ViewConfig } from "@repo/contract/view/view-schema";
import {
  createViewInput,
  saveViewForEveryoneInput,
  updateViewInput,
} from "@repo/contract/view/view-schema";
import { keyOf } from "@repo/contract/layer/layers";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { viewHref } from "@repo/contract/workspace/workspace-paths";
import { call } from "@orpc/server";

import { getPluginRegistry } from "../../plugin/registry";
import { appRouter } from "../../root-router";
import type { RecordLinks } from "../compact";
import type { Presenters, PresentView } from "./presenter";
import { answerWithIndex, presenter, toJson } from "./presenter";

const presentLayerPaths = (paths: readonly string[], slugs: ReadonlyMap<string, string>) =>
  paths.map((path) => {
    const column = keyOf(path, "column");

    return column === null ? path : columnPath(slugs.get(column) ?? column);
  });

const presentViewConfig = (config: ViewConfig, slugs: ReadonlyMap<string, string>) => {
  const slug = (attributeId: string) => slugs.get(attributeId) ?? attributeId;

  return toJson({
    columns: config.columns.map((column) => ({ ...column, attributeId: slug(column.attributeId) })),
    filter: {
      conditions: config.filter.conditions.map((condition) =>
        isSqlCondition(condition)
          ? condition
          : {
              attributeId: slug(condition.attributeId),
              operator: condition.operator,
              value: condition.value,
            },
      ),
      join: config.filter.join,
    },
    rowHeight: config.rowHeight,
    sorts: config.sorts.map((sort) => ({
      attributeId: slug(sort.attributeId),
      direction: sort.direction,
    })),
  });
};

export const presentView = (
  view: View,
  {
    links,
    object,
    slugs,
  }: { links: RecordLinks; object: Pick<CrmObject, "slug">; slugs: ReadonlyMap<string, string> },
) => {
  const refs = getPluginRegistry().viewTypes.get(view.type)?.attributeRefs ?? new Map();

  const presented: JsonObject = {
    config: presentViewConfig(view.config, slugs),
    id: view.id,
    name: view.name,
    options: presentAttributeRefs(view.config.options[view.type] ?? {}, refs, (id) =>
      slugs.get(id),
    ),
    type: view.type,
    url: `${links.origin}${viewHref(links.workspace, object.slug, view.id)}`,
  };

  if (view.mine.length > 0) {
    presented.mine = presentLayerPaths(view.mine, slugs);
  }

  if (view.typeState !== "available") {
    presented.typeState = view.typeState;
  }

  return presented;
};

const presentAnsweredView = async (
  answer: Promise<{ activityIds: string[]; view: View }>,
  presentFor: PresentView,
  object: string,
) => {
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
