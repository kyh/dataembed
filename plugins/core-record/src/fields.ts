import type { Field } from "@repo/contract/field/field-schema";
import { isVisibleField } from "@repo/contract/field/field-schema";

export const fieldsToShow = (fields: readonly Field[], chosen: readonly string[]) => {
  const visible = fields.filter(isVisibleField);
  const byId = new Map(visible.map((field) => [field.id, field]));
  const shown = [...new Set(chosen)].flatMap((id) => byId.get(id) ?? []);

  return shown.length === 0 ? visible : shown;
};

export const fieldsOption = (fields: readonly Field[], ids: readonly string[]) => {
  const visible = fields.flatMap((field) => (isVisibleField(field) ? [field.id] : []));

  const everyField = visible.length === ids.length && visible.every((id, at) => ids[at] === id);

  return everyField ? [] : [...ids];
};
