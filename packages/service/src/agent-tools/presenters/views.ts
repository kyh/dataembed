import { call } from "@orpc/server";
import { presentFieldRefs } from "@repo/contract/field/field-ref";
import { isSqlCondition } from "@repo/contract/filter/sql-condition";
import { keyOf } from "@repo/contract/layer/layers";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { columnPath } from "@repo/contract/view/view-layer";
import type { View, ViewConfig } from "@repo/contract/view/view-schema";
import {
  createViewInput,
  saveViewForEveryoneInput,
  updateViewInput,
} from "@repo/contract/view/view-schema";
import { viewHref } from "@repo/contract/workspace/workspace-paths";

import { getPluginRegistry } from "../../plugin/registry.ts";
import { appRouter } from "../../root-router.ts";
import type { RecordLinks } from "../compact.ts";
import type { PresenterLinks, Presenters } from "./presenter.ts";
import { answerWithIndex, presenter, toJson } from "./presenter.ts";

const presentLayerPaths = (paths: readonly string[], slugs: ReadonlyMap<string, string>) =>
  paths.map((path) => {
    const column = keyOf(path, "column");

    return column === null ? path : columnPath(slugs.get(column) ?? column);
  });

const presentViewConfig = (config: ViewConfig, slugs: ReadonlyMap<string, string>) => {
  const slug = (fieldId: string) => slugs.get(fieldId) ?? fieldId;

  return toJson({
    columns: config.columns.map((column) => ({ ...column, field: slug(column.field) })),
    filter: {
      conditions: config.filter.conditions.map((condition) =>
        isSqlCondition(condition)
          ? condition
          : {
              field: slug(condition.field),
              operator: condition.operator,
              value: condition.value,
            },
      ),
      join: config.filter.join,
    },
    rowHeight: config.rowHeight,
    sorts: config.sorts.map((sort) => ({
      field: slug(sort.field),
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
  const refs = getPluginRegistry().viewTypes.get(view.type)?.fieldRefs ?? new Map();

  const presented: JsonObject = {
    config: presentViewConfig(view.config, slugs),
    id: view.id,
    name: view.name,
    options: presentFieldRefs(view.config.options[view.type] ?? {}, refs, (id) => slugs.get(id)),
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
  presentFor: PresenterLinks,
  object: string,
) => {
  const { index, result } = await answerWithIndex(answer, presentFor, object);

  return {
    activityIds: result.activityIds,
    view: presentView(result.view, { links: presentFor, object: index.object, slugs: index.slugs }),
  };
};

export const viewPresenters = {
  "views.create": presenter(
    createViewInput,
    async (input, { context, links }) =>
      await presentAnsweredView(
        call(appRouter.views.create, input, { context }),
        links,
        input.object,
      ),
  ),
  "views.saveForEveryone": presenter(
    saveViewForEveryoneInput,
    async (input, { context, links }) =>
      await presentAnsweredView(
        call(appRouter.views.saveForEveryone, input, { context }),
        links,
        input.object,
      ),
  ),
  "views.update": presenter(
    updateViewInput,
    async (input, { context, links }) =>
      await presentAnsweredView(
        call(appRouter.views.update, input, { context }),
        links,
        input.object,
      ),
  ),
} satisfies Presenters;
