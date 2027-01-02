import type { Field } from "@repo/contract/field/field-schema";
import { isIdentifier, isVisibleField } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import { contributionStateOf, whenFactsOf } from "@repo/contract/plugin/when";
import type { JsonObject } from "@repo/contract/value/value-schema";
import type { View } from "@repo/contract/view/view-schema";

import type { ClientViewType } from "#/plugin-host/registry.ts";

type ViewType = Pick<ClientViewType, "declaration" | "pluginId" | "spec" | "type">;

type OfferedView =
  | { kind: "new"; options: JsonObject; viewType: ViewType }
  | { kind: "saved"; view: View; viewType: ViewType };

const startingOptions = (
  { declaration, spec }: Pick<ViewType, "declaration" | "spec">,
  fields: readonly Field[],
) => {
  const options: JsonObject = {};

  for (const [key, ref] of spec.fieldRefs) {
    if (declaration.options.shape[key]?.safeParse(undefined).success !== true) {
      const { names } = ref;
      const named = names ? fields.filter(({ slug }) => names.includes(slug)) : fields;
      const wanted = ref.types.find((type) => named.some((field) => field.type === type));
      const field = ref.types.length === 0 ? named[0] : named.find(({ type }) => type === wanted);

      if (!field) {
        return null;
      }

      options[key] = ref.many ? [field.id] : field.id;
    }
  }

  return declaration.options.safeParse(options).success ? options : null;
};

/**
 * The views an object can be seen in: its saved ones, then, for who may make one, each type that
 * fits its fields and has none, each required field the first of the first type it takes (and, where
 * it names any, so named) that the object has, free text, its ids and names aside. What doesn't fit, or is from a plugin that's off, isn't offered.
 */
export const offeredViews = ({
  fields,
  mayCreate,
  object,
  onPluginIds,
  viewTypes,
  views,
}: {
  fields: readonly Field[];
  mayCreate: boolean;
  object: Pick<DataObject, "labelFieldId" | "slug">;
  onPluginIds: ReadonlySet<string>;
  viewTypes: readonly ViewType[];
  views: readonly View[];
}) => {
  const visible = fields.filter(isVisibleField);

  const pickable = visible.filter(
    (field) => field.id !== object.labelFieldId && field.type !== "text" && !isIdentifier(field),
  );

  const facts = whenFactsOf(object, visible);

  const fitting = viewTypes.filter(
    ({ declaration, pluginId }) =>
      contributionStateOf({ on: onPluginIds.has(pluginId), when: declaration.when }, facts) ===
      "available",
  );

  const saved = views
    .toSorted((a, b) => a.position - b.position)
    .flatMap<OfferedView>((view) => {
      const viewType = fitting.find(({ type }) => type === view.type);

      return viewType && view.typeState === "available" ? [{ kind: "saved", view, viewType }] : [];
    });

  if (!mayCreate) {
    return saved;
  }

  return [
    ...saved,
    ...fitting.flatMap<OfferedView>((viewType) => {
      const options = views.some(({ type }) => type === viewType.type)
        ? null
        : startingOptions(viewType, pickable);

      return options === null ? [] : [{ kind: "new", options, viewType }];
    }),
  ];
};
