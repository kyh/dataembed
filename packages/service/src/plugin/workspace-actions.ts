import { accessAt } from "@repo/contract";
import type { ActionPlace } from "@repo/contract/action/action-offer";
import type { ActionResult, RunActionInput } from "@repo/contract/action/action-schema";
import { panelCallVerdict } from "@repo/contract/plugin/frame-bridge";
import type { WorkspaceAction } from "@repo/contract/plugin/workspace-action";
import {
  workspaceActionCallInput,
  workspaceActionInputSchema,
  workspaceActionTargetProblem,
} from "@repo/contract/plugin/workspace-action";
import { jsonValueSchema } from "@repo/contract/value/value-schema";
import { db } from "@repo/db/drizzle-client";
import type { z } from "zod";

import { badRequest, preconditionFailed } from "../errors.ts";
import { requireObjectRow } from "../object/metadata.ts";
import type { ORPCContext } from "../orpc-context.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { inputJsonSchema } from "./json-schema.ts";
import { findWorkspaceAction, resolveWorkspacePlugins } from "./workspace-plugins.ts";

type ActionSite = { object: ActionPlace["object"] & { slug: string } } | null;

const offeredAt = (action: WorkspaceAction, on: ActionSite) =>
  on === null
    ? action.target === "workspace"
    : action.target !== "workspace" &&
      (action.objects === undefined || action.objects.includes(on.object.slug));

const toWorkspaceActionSummary = (pluginId: string, action: WorkspaceAction) => ({
  calls: action.call.procedure,
  description: action.description,
  icon: action.icon,
  id: action.id,
  input: inputJsonSchema(workspaceActionInputSchema(action.params)),
  pluginId,
  requires: [],
  target: action.target,
  title: action.title,
});

/** Each site's workspace plugin actions, as the reader's layers resolve the plugins. */
export const listWorkspaceActionsByTarget = async (
  reader: Pick<WorkspaceContext, "workspaceId" | "userId">,
  targets: readonly ActionSite[],
) => {
  const plugins = await resolveWorkspacePlugins(reader);

  return targets.map((on) =>
    plugins.flatMap(({ id, manifest }) =>
      manifest.actions
        .filter((action) => offeredAt(action, on))
        .map((action) => toWorkspaceActionSummary(id, action)),
    ),
  );
};

const givenValues = (data: Record<string, boolean | number | string | undefined>) =>
  Object.fromEntries(
    Object.entries(data).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]])),
  );

const issuesText = (error: z.ZodError) =>
  error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; ");

/**
 * Makes the action's one call as whoever runs it, through the app router: their role, scope and
 * approvals hold, and the call logs its own activity and undo.
 */
export const runWorkspaceAction = async (
  context: ORPCContext,
  workspace: WorkspaceContext,
  input: RunActionInput & { workspace: string },
) => {
  const action = await findWorkspaceAction(workspace, input.pluginId, input.actionId);
  const verdict = panelCallVerdict(action.call.procedure, accessAt, "an action");

  if (!verdict.allowed) {
    throw preconditionFailed(`"${action.title}" can't run: ${verdict.reason}.`);
  }

  const given = workspaceActionInputSchema(action.params).safeParse(input.input);

  if (!given.success) {
    throw badRequest(`"${action.title}" can't take that input: ${issuesText(given.error)}.`);
  }

  const row =
    input.target.object === undefined
      ? null
      : await requireObjectRow(db, workspace.workspaceId, input.target.object);

  const target = { ...input.target, object: row?.slug };
  const problem = workspaceActionTargetProblem(action, target);

  if (problem !== null) {
    throw badRequest(problem);
  }

  const { callProcedureAs } = await import("../agent-tools/procedure-call.ts");

  const data = await callProcedureAs(
    { headers: context.headers, principal: context.principal },
    verdict.path,
    {
      ...workspaceActionCallInput(action, givenValues(given.data), target),
      workspace: input.workspace,
    },
  );

  return {
    data: jsonValueSchema.parse(data ?? null),
    kind: "result",
    message: null,
  } satisfies ActionResult;
};
