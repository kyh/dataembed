import { call } from "@orpc/server";
import { presentFieldRefs } from "@repo/contract/field/field-ref";
import { keyOf } from "@repo/contract/layer/layers";
import type { DataObject } from "@repo/contract/object/object-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { columnPath } from "@repo/contract/view/view-layer";
import type { View } from "@repo/contract/view/view-schema";
import {
  createViewInput,
  saveViewForEveryoneInput,
  updateViewInput,
} from "@repo/contract/view/view-schema";
import { relatedFieldIds, viewConfigWithSlugs } from "@repo/contract/view/view-slugs";
import { viewHref } from "@repo/contract/workspace/workspace-paths";

import { getPluginRegistry } from "../../plugin/registry.ts";
import { appRouter } from "../../root-router.ts";
import type { RecordLinks } from "../compact.ts";
import { fieldSlugs } from "../object-index.ts";
import type { PresenterLinks, Presenters } from "./presenter.ts";
import { answerWithIndex, presenter, toJson } from "./presenter.ts";

const presentLayerPaths = (paths: readonly string[], slugs: ReadonlyMap<string, string>) =>
  paths.map((path) => {
    const column = keyOf(path, "column");

    return column === null ? path : columnPath(slugs.get(column) ?? column);
  });

/** `slugs`, an object's own, with those of the fields its views reach through a reference. */
export const withRelatedSlugs = async (
  workspaceId: string,
  slugs: ReadonlyMap<string, string>,
  shown: readonly View[],
) => {
  const related = shown.flatMap(({ config }) => relatedFieldIds(config));

  return related.length === 0
    ? slugs
    : new Map([...slugs, ...(await fieldSlugs(workspaceId, related))]);
};

export const presentView = (
  view: View,
  {
    links,
    object,
    slugs,
  }: { links: RecordLinks; object: Pick<DataObject, "slug">; slugs: ReadonlyMap<string, string> },
) => {
  const refs = getPluginRegistry().viewTypes.get(view.type)?.fieldRefs ?? new Map();

  const presented: JsonObject = {
    config: toJson(viewConfigWithSlugs(view.config, slugs)),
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

  const { activityIds, view } = result;
  const slugs = await withRelatedSlugs(presentFor.workspaceId, index.slugs, [view]);

  return {
    activityIds,
    view: presentView(view, { links: presentFor, object: index.object, slugs }),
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
