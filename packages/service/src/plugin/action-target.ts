import type { ActionPlace } from "@repo/contract/plugin/action-offer";
import { actionOfferProblem } from "@repo/contract/plugin/action-offer";
import type { ActionTarget, ActionTargetKind } from "@repo/contract/plugin/plugin-schema";
import { db } from "@repo/db/drizzle-client";
import type { ResolvedTarget } from "@repo/plugin-sdk/server";

import { assertCan } from "../object/capabilities";
import { assertTablePresent } from "../data-source/drift";
import { toObjectSchema } from "../object/object-dto";
import { badRequest } from "../errors";
import { loadObjectSchema, resolveAttribute } from "../object/metadata";
import { canonicalRecordIds } from "../record/records";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { RegisteredAction } from "./registry";

type TargetField = keyof ActionTarget;

const TARGET_FIELD_SET = {
  attributeId: true,
  object: true,
  recordIds: true,
} as const satisfies Record<TargetField, true>;

const TARGET_FIELDS = Object.keys(TARGET_FIELD_SET).filter((field): field is TargetField =>
  Object.hasOwn(TARGET_FIELD_SET, field),
);

const TAKES: Record<ActionTargetKind, readonly TargetField[]> = {
  attribute: ["object", "attributeId"],
  object: ["object"],
  records: ["object", "recordIds"],
  workspace: [],
};

const RUNS_ON: Record<ActionTargetKind, string> = {
  attribute: "a field of an object",
  object: "an object",
  records: "records of an object",
  workspace: "the workspace",
};

const isGiven = (target: ActionTarget, field: TargetField) =>
  field === "recordIds" ? (target.recordIds ?? []).length > 0 : target[field] !== undefined;

const assertTakes = (action: RegisteredAction, target: ActionTarget) => {
  const stray = TARGET_FIELDS.find(
    (field) => isGiven(target, field) && !TAKES[action.target].includes(field),
  );

  if (stray) {
    throw badRequest(
      `"${action.title}" runs on ${RUNS_ON[action.target]} and takes no target.${stray}.`,
    );
  }
};

const passTarget = (action: RegisteredAction, field: TargetField) =>
  badRequest(`"${action.title}" runs on ${RUNS_ON[action.target]}: pass target.${field}.`);

const assertOffered = (action: RegisteredAction, place: ActionPlace) => {
  for (const write of action.requires) {
    assertCan(place.object, write);
  }

  const problem = actionOfferProblem(action, place);

  if (problem !== null) {
    throw badRequest(problem);
  }
};

/** Resolves to `action.target`'s own kind, or refuses. */
export const resolveActionTarget = async (
  workspace: WorkspaceContext,
  action: RegisteredAction,
  target: ActionTarget,
) => {
  assertTakes(action, target);

  if (action.target === "workspace") {
    return { kind: "workspace" } satisfies ResolvedTarget;
  }

  if (!target.object) {
    throw passTarget(action, "object");
  }

  const schema = await loadObjectSchema(db, workspace.workspaceId, target.object);

  if (action.requires.length > 0) {
    assertTablePresent(schema);
  }

  const { attributes, object } = toObjectSchema(schema);

  switch (action.target) {
    case "object": {
      assertOffered(action, { object });

      return { attributes, kind: "object", object } satisfies ResolvedTarget;
    }

    case "attribute": {
      if (!target.attributeId) {
        throw passTarget(action, "attributeId");
      }

      const attribute = resolveAttribute(object.labelPlural, attributes, target.attributeId);
      assertOffered(action, { attribute, object });

      return { attribute, attributes, kind: "attribute", object } satisfies ResolvedTarget;
    }

    case "records": {
      assertOffered(action, { object });
      const named = target.recordIds ?? [];

      const [first, ...rest] =
        named.length > 0 ? await canonicalRecordIds(workspace, object.id, named) : [];

      if (first === undefined) {
        throw badRequest(
          `Select the ${object.labelPlural.toLowerCase()} to run "${action.title}" on: pass target.recordIds.`,
        );
      }

      return {
        attributes,
        kind: "records",
        object,
        recordIds: [first, ...rest],
      } satisfies ResolvedTarget;
    }

    default: {
      throw action.target satisfies never;
    }
  }
};
