import { call } from "@orpc/server";
import {
  allowedWritesOf,
  objectRefInput,
  writeRefusalOf,
} from "@repo/contract/object/object-schema";
import type { ObjectDetail } from "@repo/contract/object/object-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";

import { appRouter } from "../../root-router.ts";
import { describeField } from "../../workspace/describe.ts";
import { objectSlugs } from "../object-index.ts";
import type { PresenterLinks, Presenters } from "./presenter.ts";
import { NO_INPUT, presenter, toJson } from "./presenter.ts";
import { presentView, withRelatedSlugs } from "./views.ts";

const presentObject = async (
  { fields, object, views }: ObjectDetail,
  presentFor: PresenterLinks,
) => {
  const { workspaceId } = presentFor;
  const slugsById = await objectSlugs(workspaceId);
  const own = new Map(fields.map((field) => [field.id, field.slug]));
  const slugs = await withRelatedSlugs(workspaceId, own, views);
  const label = fields.find((field) => field.id === object.labelFieldId);

  return {
    fields: fields.map((field) => toJson(describeField(field, slugsById, "full"))),
    object: {
      approxRecords: object.approxRecords,
      description: object.description,
      hidden: object.hidden,
      icon: object.icon,
      labelField: label?.slug ?? null,
      missing: object.missing,
      name: object.labelPlural,
      keyColumns: object.keyColumns,
      singular: object.labelSingular,
      slug: object.slug,
      table: `${object.sourceSchema}.${object.sourceTable}`,
      writeRefusal: writeRefusalOf(object.writeAccess),
      writes: allowedWritesOf(object.writeAccess),
    },
    views: views.map((view) => presentView(view, { links: presentFor, object, slugs })),
  } satisfies JsonObject;
};

export const objectPresenters = {
  "objects.get": presenter(
    objectRefInput,
    async (input, { context, links }) =>
      await presentObject(await call(appRouter.objects.get, input, { context }), links),
  ),
  "objects.list": presenter(NO_INPUT, async (input, { context }) => {
    const [{ objects, syncing }, { dataSources }] = await Promise.all([
      call(appRouter.objects.list, input, { context }),
      call(appRouter.dataSources.list, input, { context }),
    ]);

    const sourceNames = new Map(dataSources.map((source) => [source.id, source.name]));

    const listing: JsonObject = {
      objects: objects.map((object) => {
        const listed: JsonObject = {
          dataSource: sourceNames.get(object.dataSourceId) ?? object.dataSourceId,
          name: object.labelPlural,
          slug: object.slug,
        };

        if (object.hidden) {
          listed.hidden = true;
        }

        if (object.missing) {
          listed.missing = true;
        }

        if (object.keyColumns === null) {
          listed.keyless = true;
        }

        const refusal = writeRefusalOf(object.writeAccess);

        if (refusal) {
          listed.writeRefusal = refusal.reason;
        }

        return listed;
      }),
    };

    if (syncing) {
      listing.syncing = true;
    }

    return listing;
  }),
} satisfies Presenters;
