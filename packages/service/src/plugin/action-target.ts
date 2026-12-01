import type { ActionPlace } from "@repo/contract/action/action-offer";
import { actionOfferProblem } from "@repo/contract/action/action-offer";
import type { ActionTarget, ActionTargetKind } from "@repo/contract/action/action-schema";
import { db } from "@repo/db/drizzle-client";
import type { ResolvedTarget } from "@repo/plugin-sdk/server";

import { assertTablePresent } from "../data-source/drift.ts";
import { badRequest } from "../errors.ts";
import { assertCan } from "../object/capabilities.ts";
import { loadObjectSchema, resolveField } from "../object/metadata.ts";
import { toObjectSchema } from "../object/object-dto.ts";
import { canonicalRecordIds } from "../record/records.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import type { RegisteredAction } from "./registry.ts";

type TargetField = keyof ActionTarget;

const TARGET_FIELD_SET = {
  field: true,
  object: true,
  recordIds: true,
} as const satisfies Record<TargetField, true>;

const TARGET_FIELDS = Object.keys(TARGET_FIELD_SET).filter((field): field is TargetField =>
  Object.hasOwn(TARGET_FIELD_SET, field),
);

const TAKES: Record<ActionTargetKind, readonly TargetField[]> = {
  field: ["object", "field"],
  object: ["object"],
  records: ["object", "recordIds"],
  workspace: [],
};

const RUNS_ON: Record<ActionTargetKind, string> = {
  field: "a field of an object",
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

  if (target.object === undefined || target.object === "") {
    throw passTarget(action, "object");
  }

  const schema = await loadObjectSchema(db, workspace.workspaceId, target.object);

  if (action.requires.length > 0) {
    assertTablePresent(schema);
  }

  const { fields, object } = toObjectSchema(schema);

  switch (action.target) {
    case "object": {
      assertOffered(action, { object });

      return { fields, kind: "object", object } satisfies ResolvedTarget;
    }

    case "field": {
      if (target.field === undefined || target.field === "") {
        throw passTarget(action, "field");
      }

      const field = resolveField(object.labelPlural, fields, target.field);
      assertOffered(action, { field, object });

      return { field, fields, kind: "field", object } satisfies ResolvedTarget;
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
        fields,
        kind: "records",
        object,
        recordIds: [first, ...rest],
      } satisfies ResolvedTarget;
    }

    default: {
      const exhaustive: never = action.target;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};
