import { call } from "@orpc/server";
import { fieldRefOptionsOfJsonSchema, presentFieldRefs } from "@repo/contract/field/field-ref";
import type { Layout, ResolvedSection } from "@repo/contract/layout/layout-schema";
import {
  layoutTargetInput,
  saveLayoutForEveryoneInput,
  updateLayoutInput,
} from "@repo/contract/layout/layout-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";

import { appRouter } from "../../root-router.ts";
import { openObjectIndex } from "../object-index.ts";
import type { PresenterLinks, Presenters } from "./presenter.ts";
import { presenter, toJson } from "./presenter.ts";

export const presentLayout = (layout: Layout, slugs: ReadonlyMap<string, string>) => {
  const slugOf = (id: string) => slugs.get(id);

  const contributions = new Map(
    layout.contributions.map((contribution) => [contribution.id, contribution]),
  );

  const presentSection = (section: ResolvedSection) => {
    const schema = contributions.get(section.id)?.optionsSchema ?? null;
    const refs = schema === null ? new Map() : fieldRefOptionsOfJsonSchema(schema);

    const presented: JsonObject = {
      id: section.id,
      options: presentFieldRefs(section.options, refs, slugOf),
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
    places: Object.fromEntries(
      layout.places.map((place) => [place.place, place.sections.map(presentSection)]),
    ),
    surface: layout.surface,
    ...(layout.template !== null && {
      template: {
        id: layout.template.id,
        setBy: layout.template.setBy,
        title: layout.template.title,
      },
    }),
    ...(layout.surface === "shell" && {
      templates: layout.templates.map(({ description, frame, id, theme, title }) => ({
        description,
        frame,
        id,
        theme,
        title,
      })),
      theme:
        layout.theme === null
          ? null
          : { id: layout.theme.id, setBy: layout.theme.setBy, title: layout.theme.title },
      themes: toJson(layout.themes),
    }),
  };
};

const presentLayoutOf = async ({ layout }: { layout: Layout }, { workspaceId }: PresenterLinks) => {
  if (layout.object === null) {
    return presentLayout(layout, new Map());
  }

  const index = await openObjectIndex(workspaceId, layout.object.id);

  return presentLayout(layout, index.slugs);
};

const presentLayoutWrite = async (
  answer: { activityIds: string[]; layout: Layout },
  presentFor: PresenterLinks,
) => ({
  ...(await presentLayoutOf(answer, presentFor)),
  activityIds: answer.activityIds,
});

export const layoutPresenters = {
  "layouts.get": presenter(
    layoutTargetInput,
    async (input, { context, links }) =>
      await presentLayoutOf(await call(appRouter.layouts.get, input, { context }), links),
  ),
  "layouts.saveForEveryone": presenter(
    saveLayoutForEveryoneInput,
    async (input, { context, links }) =>
      await presentLayoutWrite(
        await call(appRouter.layouts.saveForEveryone, input, { context }),
        links,
      ),
  ),
  "layouts.update": presenter(
    updateLayoutInput,
    async (input, { context, links }) =>
      await presentLayoutWrite(await call(appRouter.layouts.update, input, { context }), links),
  ),
} satisfies Presenters;
