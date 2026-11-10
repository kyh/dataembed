// Running an action needs the write scope, which reads too: whether an id exists is record data.
// The host hands `execute` exactly its target kind, refusing up front what the caller got wrong in
// words that name the fix, so no plugin checks it again.
import type { ActionPlace } from "@repo/contract/plugin/action-offer";
import { actionOfferProblem } from "@repo/contract/plugin/action-offer";
import type { ActionTarget, ActionTargetKind } from "@repo/contract/plugin/plugin-schema";
import { db } from "@repo/db/drizzle-client";
import type { ResolvedTarget } from "@repo/plugin-sdk/server";

import { assertCan } from "../crm/capabilities";
import { assertTablePresent } from "../crm/drift";
import { toAttribute, toCrmObject } from "../crm/dto";
import { badRequest } from "../crm/errors";
import { loadObjectSchema, resolveAttribute } from "../crm/metadata";
import { canonicalRecordIds } from "../crm/records";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { RegisteredAction } from "./registry";

type TargetField = keyof ActionTarget;

// A record, so a field added to ActionTarget fails to compile until it is listed here.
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
  attribute: "an attribute of an object",
  object: "an object",
  records: "records of an object",
  workspace: "the workspace",
};

const isGiven = (target: ActionTarget, field: TargetField) =>
  field === "recordIds" ? (target.recordIds ?? []).length > 0 : target[field] !== undefined;

/** A field the kind doesn't take is refused rather than ignored: it could widen what a run does. */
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

/** A refused write keeps the code its reason has (`assertCan`); the rest of the rule is a 400. */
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
): Promise<ResolvedTarget> => {
  assertTakes(action, target);
  if (action.target === "workspace") {
    return { kind: "workspace" };
  }
  if (!target.object) {
    throw passTarget(action, "object");
  }
  const schema = await loadObjectSchema(db, workspace.organizationId, target.object);
  if (action.requires.length > 0) {
    assertTablePresent({ object: schema.object, source: schema.dataSource });
  }
  const object = toCrmObject(schema.object, schema.dataSource);
  const attributes = schema.attributes.map((row) => toAttribute(row, object));
  switch (action.target) {
    case "object": {
      assertOffered(action, { attributes, object });
      return { attributes, kind: "object", object };
    }
    case "attribute": {
      if (!target.attributeId) {
        throw passTarget(action, "attributeId");
      }
      const attribute = resolveAttribute(object.labelPlural, attributes, target.attributeId);
      assertOffered(action, { attribute, attributes, object });
      return { attribute, attributes, kind: "attribute", object };
    }
    case "records": {
      assertOffered(action, { attributes, object });
      const named = target.recordIds ?? [];
      const [first, ...rest] =
        named.length > 0 ? await canonicalRecordIds(workspace, object.id, named) : [];
      if (first === undefined) {
        throw badRequest(
          `Select the ${object.labelPlural.toLowerCase()} to run "${action.title}" on: pass target.recordIds.`,
        );
      }
      return { attributes, kind: "records", object, recordIds: [first, ...rest] };
    }
    default: {
      throw action.target satisfies never;
    }
  }
};
