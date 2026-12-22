import type { DataObject, RecordWrite } from "../object/object-schema.ts";
import { refusedWriteMessage } from "../object/object-schema.ts";
import type { ActionTargetKind } from "./action-schema.ts";

export interface OfferedAction {
  requires: readonly RecordWrite[];
  target: ActionTargetKind;
  title: string;
}

export interface ActionPlace {
  /** The field, for a `field` action. */
  field?: { label: string; writable: { update: boolean } };
  object: Pick<DataObject, "labelPlural" | "writeAccess">;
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
