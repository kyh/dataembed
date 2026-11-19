import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { isVisibleAttribute } from "@repo/contract/crm/attribute-schema";

export const fieldsToShow = (attributes: readonly Attribute[], chosen: readonly string[]) => {
  const visible = attributes.filter(isVisibleAttribute);
  const byId = new Map(visible.map((attribute) => [attribute.id, attribute]));
  const shown = [...new Set(chosen)].flatMap((id) => byId.get(id) ?? []);

  return shown.length === 0 ? visible : shown;
};

export const fieldsOption = (attributes: readonly Attribute[], ids: readonly string[]) => {
  const visible = attributes.flatMap((attribute) =>
    isVisibleAttribute(attribute) ? [attribute.id] : [],
  );

  const everyField = visible.length === ids.length && visible.every((id, at) => ids[at] === id);

  return everyField ? [] : [...ids];
};
