import type { JsonObject } from "@repo/contract/crm/value-schema";
import { objectRefInput, writeRefusalOf } from "@repo/contract/object/object-schema";
import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import { call } from "@orpc/server";

import { describeAttribute } from "../../crm/describe";
import { appRouter } from "../../root-router";
import { objectSlugs } from "../object-index";
import type { Presenters, PresentView } from "./presenter";
import { NO_INPUT, presenter, toJson } from "./presenter";
import { presentView } from "./views";

const presentObject = async (
  { attributes, object, views }: ObjectWithSchema,
  presentFor: PresentView,
): Promise<JsonObject> => {
  const { organizationId } = presentFor;
  const slugsById = await objectSlugs(organizationId);
  const attributeSlugs = new Map(attributes.map((attribute) => [attribute.id, attribute.slug]));
  const label = attributes.find((attribute) => attribute.id === object.labelAttributeId);
  return {
    attributes: attributes.map((attribute) =>
      toJson(describeAttribute(attribute, slugsById, "full")),
    ),
    object: {
      approxRecords: object.approxRows,
      canCreate: object.writeAccess.insert.allowed,
      canDelete: object.writeAccess.delete.allowed,
      canUpdate: object.writeAccess.update.allowed,
      description: object.description,
      hidden: object.isHidden,
      icon: object.icon,
      labelAttribute: label?.slug ?? null,
      missing: object.missing,
      name: object.labelPlural,
      primaryKey: object.primaryKey,
      singular: object.labelSingular,
      slug: object.slug,
      table: `${object.sourceSchema}.${object.sourceTable}`,
      writeRefusal: writeRefusalOf(object.writeAccess),
    },
    views: views.map((view) =>
      presentView(view, { links: presentFor, object, slugs: attributeSlugs }),
    ),
  };
};

export const objectPresenters = {
  "objects.get": presenter(
    objectRefInput,
    async (input, { context, view }) =>
      await presentObject(await call(appRouter.objects.get, input, { context }), view),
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
        if (object.isHidden) {
          listed.hidden = true;
        }
        if (object.missing) {
          listed.missing = true;
        }
        if (object.primaryKey === null) {
          listed.keyless = true;
        }
        const refusal = writeRefusalOf(object.writeAccess);
        if (refusal) {
          listed.writeRefusal = refusal.reason;
        }
        return listed;
      }),
    };
    // Only while one runs, as an object's flags are only when set.
    if (syncing) {
      listing.syncing = true;
    }
    return listing;
  }),
} satisfies Presenters;
