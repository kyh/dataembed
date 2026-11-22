import type { CrmObject, ObjectCapability } from "../object/object-schema";
import { refusedWriteMessage } from "../object/object-schema";
import type { ActionTargetKind } from "./plugin-schema";

export interface OfferedAction {
  requires: readonly ObjectCapability[];
  target: ActionTargetKind;
  title: string;
}

export interface ActionPlace {
  /** The field, for an `field` action. */
  field?: { label: string; writable: { update: boolean } };
  object: Pick<CrmObject, "labelPlural" | "writeAccess">;
}

/** Why the action isn't offered at this place, or null when it is. */
export const actionOfferProblem = (action: OfferedAction, place: ActionPlace) => {
  const { field, object } = place;

  if (action.target === "workspace") {
    return `"${action.title}" runs on the workspace, not on ${object.labelPlural}.`;
  }

  for (const write of action.requires) {
    const access = object.writeAccess[write];

    if (!access.allowed) {
      return refusedWriteMessage(object, write, access);
    }
  }

  if (field && action.requires.includes("update") && !field.writable.update) {
    return `${field.label} can't be changed, so "${action.title}" can't run on it.`;
  }

  return null;
};
