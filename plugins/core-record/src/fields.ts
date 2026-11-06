import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { isVisibleAttribute } from "@repo/contract/crm/attribute-schema";

/**
 * The fields the Fields section shows: those `chosen` names, in that order, that are visible (a
 * field hidden or gone since is left out); every visible field, in the object's order, when it
 * names none of them.
 */
export const fieldsToShow = (
  attributes: readonly Attribute[],
  chosen: readonly string[],
): Attribute[] => {
  const visible = attributes.filter(isVisibleAttribute);
  const byId = new Map(visible.map((attribute) => [attribute.id, attribute]));
  const shown = [...new Set(chosen)].flatMap((id) => byId.get(id) ?? []);
  return shown.length === 0 ? visible : shown;
};

/**
 * The option that shows `ids`, in that order: none when they are every visible field in the
 * object's order, so fields added later show too.
 */
export const fieldsOption = (
  attributes: readonly Attribute[],
  ids: readonly string[],
): string[] => {
  const visible = attributes.filter(isVisibleAttribute).map((attribute) => attribute.id);
  const everyField = visible.length === ids.length && visible.every((id, at) => ids[at] === id);
  return everyField ? [] : [...ids];
};
