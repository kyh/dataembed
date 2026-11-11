// The one offer rule: listing an object's actions, the app's menus and running one all ask it, so
// an action is offered exactly where it would run, and refused elsewhere in the words it states.
import { acceptsType } from "../crm/attribute-ref";
import type { CrmObject, ObjectCapability } from "../object/object-schema";
import { refusedWriteMessage } from "../object/object-schema";
import type { ActionTargetKind } from "./plugin-schema";

export interface OfferedAction {
  /** Empty: any type. */
  attributeTypes: readonly string[];
  requires: readonly ObjectCapability[];
  target: ActionTargetKind;
  title: string;
}

export interface ActionPlace {
  /** The column, for an attribute action: checked instead of `attributes`. */
  attribute?: { label: string; type: string; writable: { update: boolean } };
  attributes: readonly { type: string }[];
  object: Pick<CrmObject, "labelPlural" | "writeAccess">;
}

/** Why the action isn't offered at this place, or null when it is. */
export const actionOfferProblem = (action: OfferedAction, place: ActionPlace): string | null => {
  const { object } = place;
  if (action.target === "workspace") {
    return `"${action.title}" runs on the workspace, not on ${object.labelPlural}.`;
  }
  for (const write of action.requires) {
    const access = object.writeAccess[write];
    if (!access.allowed) {
      return refusedWriteMessage(object, write, access);
    }
  }
  const applies = (type: string) => acceptsType(action.attributeTypes, type);
  if (place.attribute) {
    const { label, type, writable } = place.attribute;
    if (action.requires.includes("update") && !writable.update) {
      return `${label} can't be changed, so "${action.title}" can't run on it.`;
    }
    return applies(type) ? null : `"${action.title}" doesn't apply to ${label}.`;
  }
  return action.attributeTypes.length === 0 ||
    place.attributes.some((attribute) => applies(attribute.type))
    ? null
    : `"${action.title}" doesn't apply to ${object.labelPlural}.`;
};
