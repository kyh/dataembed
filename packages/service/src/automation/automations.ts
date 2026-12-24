import { randomBytes } from "node:crypto";

import { lowerScope } from "@repo/contract/access";
import type {
  AutomationTrigger,
  createAutomationInput,
  StoredTrigger,
  updateAutomationInput,
} from "@repo/contract/automation/automation-schema";
import { isUuid } from "@repo/contract/text";
import { displayName } from "@repo/contract/workspace/display-name";
import { and, asc, count, desc, eq, inArray, isNull, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSessions, automations, fields, mcpServers, objects } from "@repo/db/drizzle-schema";
import { users } from "@repo/db/drizzle-schema-auth";
import type { z } from "zod";

import { APP_URL } from "../auth/app-url.ts";
import { badRequest, conflict, forbidden, notFound } from "../errors.ts";
import { presentJobRows } from "../job/jobs.ts";
import { loadFieldRows, requireObjectRow, resolveFields } from "../object/metadata.ts";
import { requireWorkspaceProfile } from "../plugin/workspace-plugins.ts";
import { membersAmong } from "../workspace/membership.ts";
import { adminRefusal } from "../workspace/procedure-access.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import type { AutomationRow } from "./automation-runs.ts";
import {
  automationStateOf,
  hookSecretHash,
  pauseQueue,
  queuedCount,
  stillHasTrigger,
  triggerOf,
} from "./automation-runs.ts";

const MAX_AUTOMATIONS = 50;
const RUNS_SHOWN = 20;
const HOOK_SECRET_PREFIX = "deh_";

const NO_SUCH_AUTOMATION = "There's no such automation in this workspace.";

type CreateInput = z.infer<typeof createAutomationInput>;

type UpdateInput = z.infer<typeof updateAutomationInput>;

type TriggerInput = CreateInput["trigger"];

const hookUrlOf = (automationId: string) =>
  new URL(`/api/hooks/automations/${automationId}`, APP_URL).toString();

const editRefusal = (workspace: WorkspaceContext, row: AutomationRow) =>
  row.userId === workspace.userId
    ? null
    : adminRefusal(workspace, "change another person's automation");

const storedTriggerOf = async (workspace: WorkspaceContext, trigger: TriggerInput) => {
  switch (trigger.kind) {
    case "records": {
      const object = await requireObjectRow(db, workspace.workspaceId, trigger.object);
      const rows = await loadFieldRows(db, workspace.workspaceId, object.id);
      const named = resolveFields(object.labelPlural, rows, trigger.fields);

      return {
        fieldIds: named.map((field) => field.id),
        kind: "records",
        objectId: object.id,
        on: [...new Set(trigger.on)],
      } satisfies StoredTrigger;
    }

    case "schedule": {
      return { every: trigger.every, kind: "schedule" } satisfies StoredTrigger;
    }

    case "webhook": {
      return { kind: "webhook" } satisfies StoredTrigger;
    }

    default: {
      const exhaustive: never = trigger;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const mcpServerIdsOf = async (workspace: WorkspaceContext, refs: readonly string[]) => {
  if (refs.length === 0) {
    return [];
  }

  const ids = refs.filter(isUuid);

  const rows = await db
    .select({ id: mcpServers.id, name: mcpServers.name })
    .from(mcpServers)
    .where(
      and(
        eq(mcpServers.workspaceId, workspace.workspaceId),
        or(
          inArray(mcpServers.name, [...refs]),
          ids.length === 0 ? undefined : inArray(mcpServers.id, ids),
        ),
      ),
    );

  return refs.map((ref) => {
    const found = rows.find((row) => row.id === ref || row.name === ref);

    if (found === undefined) {
      throw badRequest(`No MCP server "${ref}" in this workspace: mcp_servers_list has them.`);
    }

    return found.id;
  });
};

const newHookSecret = () => `${HOOK_SECRET_PREFIX}${randomBytes(24).toString("base64url")}`;

interface Lookups {
  fieldLabels: Map<string, string>;
  objects: Map<string, { id: string; label: string; slug: string }>;
  owners: Map<string, string>;
  servers: Map<string, string>;
}

const lookupsFor = async (rows: readonly AutomationRow[]) => {
  const triggers = rows.map(triggerOf);

  const objectIds = [
    ...new Set(
      triggers.flatMap((trigger) => (trigger.kind === "records" ? [trigger.objectId] : [])),
    ),
  ];

  const fieldIds = [
    ...new Set(triggers.flatMap((trigger) => (trigger.kind === "records" ? trigger.fieldIds : []))),
  ];

  const serverIds = [...new Set(rows.flatMap((row) => row.mcpServerIds))];
  const ownerIds = [...new Set(rows.flatMap((row) => (row.userId === null ? [] : [row.userId])))];

  const [objectRows, fieldRows, servers, owners] = await Promise.all([
    objectIds.length === 0
      ? []
      : db
          .select({ id: objects.id, label: objects.labelPlural, slug: objects.slug })
          .from(objects)
          .where(inArray(objects.id, objectIds)),
    fieldIds.length === 0
      ? []
      : db
          .select({ id: fields.id, label: fields.label })
          .from(fields)
          .where(inArray(fields.id, fieldIds)),
    serverIds.length === 0
      ? []
      : db
          .select({ id: mcpServers.id, name: mcpServers.name })
          .from(mcpServers)
          .where(inArray(mcpServers.id, serverIds)),
    ownerIds.length === 0
      ? []
      : db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, ownerIds)),
  ]);

  return {
    fieldLabels: new Map(fieldRows.map((row) => [row.id, row.label])),
    objects: new Map(objectRows.map((row) => [row.id, row])),
    owners: new Map(owners.map((row) => [row.id, row.name])),
    servers: new Map(servers.map((row) => [row.id, row.name])),
  } satisfies Lookups;
};

const triggerDto = (row: AutomationRow, lookups: Lookups) => {
  const trigger = triggerOf(row);

  switch (trigger.kind) {
    case "records": {
      return {
        fields: trigger.fieldIds.map((id) => ({
          id,
          label: lookups.fieldLabels.get(id) ?? "(deleted field)",
        })),
        kind: "records",
        object: lookups.objects.get(trigger.objectId) ?? null,
        on: trigger.on,
      } satisfies AutomationTrigger;
    }

    case "schedule": {
      return { every: trigger.every, kind: "schedule" } satisfies AutomationTrigger;
    }

    case "webhook": {
      return { kind: "webhook", url: hookUrlOf(row.id) } satisfies AutomationTrigger;
    }

    default: {
      const exhaustive: never = trigger;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const lastRunsOf = async (workspace: WorkspaceContext, rows: readonly AutomationRow[]) => {
  if (rows.length === 0) {
    return new Map<string, Awaited<ReturnType<typeof presentJobRows>>[number]>();
  }

  const runs = await db
    .selectDistinctOn([agentSessions.automationId])
    .from(agentSessions)
    .where(
      and(
        inArray(
          agentSessions.automationId,
          rows.map((row) => row.id),
        ),
        isNull(agentSessions.deletedAt),
      ),
    )
    .orderBy(agentSessions.automationId, desc(agentSessions.createdAt));

  const jobs = await presentJobRows(workspace, runs);

  return new Map(
    runs.flatMap((run, index) => {
      const job = jobs[index];

      return run.automationId === null || job === undefined
        ? []
        : [[run.automationId, job] as const];
    }),
  );
};

const present = async (workspace: WorkspaceContext, rows: readonly AutomationRow[]) => {
  const [lookups, lastRuns, makers] = await Promise.all([
    lookupsFor(rows),
    lastRunsOf(workspace, rows),
    membersAmong(
      db,
      workspace.workspaceId,
      rows.map((row) => row.userId),
    ),
  ]);

  return rows.map((row) => ({
    canEdit: editRefusal(workspace, row) === null,
    mcpServers: row.mcpServerIds.flatMap((id) => {
      const name = lookups.servers.get(id);

      return name === undefined ? [] : [{ id, name }];
    }),
    createdAt: row.createdAt.toISOString(),
    id: row.id,
    lastRun: lastRuns.get(row.id) ?? null,
    name: row.name,
    owner: row.userId === null ? null : (lookups.owners.get(row.userId) ?? null),
    profile: row.profile,
    prompt: row.prompt,
    queued: queuedCount(row),
    scope: row.scope,
    status: automationStateOf(row, makers).status,
    trigger: triggerDto(row, lookups),
  }));
};

const presentOne = async (workspace: WorkspaceContext, row: AutomationRow) => {
  const [dto] = await present(workspace, [row]);

  if (dto === undefined) {
    throw new Error("An automation presented nothing.");
  }

  return dto;
};

const loadAutomation = async (workspace: WorkspaceContext, automationId: string) => {
  const row = await db.query.automations.findFirst({
    where: { id: automationId, workspaceId: workspace.workspaceId },
  });

  if (!row) {
    throw notFound(NO_SUCH_AUTOMATION);
  }

  return row;
};

const editable = async (workspace: WorkspaceContext, automationId: string) => {
  const row = await loadAutomation(workspace, automationId);
  const refusal = editRefusal(workspace, row);

  if (refusal !== null) {
    throw forbidden(refusal);
  }

  return row;
};

export const listAutomations = async (workspace: WorkspaceContext) => {
  const rows = await db
    .select()
    .from(automations)
    .where(eq(automations.workspaceId, workspace.workspaceId))
    .orderBy(asc(automations.createdAt), asc(automations.id));

  return await present(workspace, rows);
};

export const getAutomation = async (workspace: WorkspaceContext, automationId: string) => {
  const row = await loadAutomation(workspace, automationId);

  const runs = await db
    .select()
    .from(agentSessions)
    .where(and(eq(agentSessions.automationId, row.id), isNull(agentSessions.deletedAt)))
    .orderBy(desc(agentSessions.createdAt), desc(agentSessions.id))
    .limit(RUNS_SHOWN);

  const [dto, jobs] = await Promise.all([
    presentOne(workspace, row),
    presentJobRows(workspace, runs),
  ]);

  return { automation: dto, runs: jobs };
};

export const createAutomation = async (workspace: WorkspaceContext, input: CreateInput) => {
  const [counted] = await db
    .select({ n: count() })
    .from(automations)
    .where(eq(automations.workspaceId, workspace.workspaceId));

  if ((counted?.n ?? 0) >= MAX_AUTOMATIONS) {
    throw badRequest(`A workspace has at most ${MAX_AUTOMATIONS} automations: delete one first.`);
  }

  const [trigger, mcpServerIds] = await Promise.all([
    storedTriggerOf(workspace, input.trigger),
    mcpServerIdsOf(workspace, input.mcpServers),
    input.profile === undefined ? null : requireWorkspaceProfile(workspace, input.profile),
  ]);

  const hookSecret = trigger.kind === "webhook" ? newHookSecret() : null;

  const [row] = await db
    .insert(automations)
    .values({
      mcpServerIds: [...new Set(mcpServerIds)],
      hookSecretHash: hookSecret === null ? null : hookSecretHash(hookSecret),
      name: displayName(input.name, input.name.length),
      workspaceId: workspace.workspaceId,
      profile: input.profile ?? null,
      prompt: input.prompt,
      scope: lowerScope(workspace.scope, "write"),
      trigger,
      userId: workspace.userId,
    })
    .returning();

  if (!row) {
    throw new Error("The automation wasn't created.");
  }

  return { automation: await presentOne(workspace, row), hookSecret };
};

export const updateAutomation = async (workspace: WorkspaceContext, input: UpdateInput) => {
  const row = await editable(workspace, input.automationId);
  const before = triggerOf(row);

  const [trigger, mcpServerIds] = await Promise.all([
    input.trigger === undefined ? null : storedTriggerOf(workspace, input.trigger),
    input.mcpServers === undefined ? null : mcpServerIdsOf(workspace, input.mcpServers),
    input.profile === undefined || input.profile === null || input.profile === row.profile
      ? null
      : requireWorkspaceProfile(
          { userId: row.userId ?? workspace.userId, workspaceId: workspace.workspaceId },
          input.profile,
        ),
  ]);

  const hookSecret =
    trigger?.kind === "webhook" && before.kind !== "webhook" ? newHookSecret() : null;

  const values: Partial<typeof automations.$inferInsert> = {};

  if (trigger !== null) {
    values.trigger = trigger;
    values.queue = [];
    values.queueOverflow = 0;
    values.lastTickAt = null;

    if (trigger.kind !== "webhook") {
      values.hookSecretHash = null;
    } else if (hookSecret !== null) {
      values.hookSecretHash = hookSecretHash(hookSecret);
    }
  }

  if (mcpServerIds !== null) {
    values.mcpServerIds = [...new Set(mcpServerIds)];
  }

  if (input.name !== undefined) {
    values.name = displayName(input.name, input.name.length);
  }

  if (input.prompt !== undefined) {
    values.prompt = input.prompt;
  }

  if (input.profile !== undefined) {
    values.profile = input.profile;
  }

  if (Object.keys(values).length === 0) {
    return { automation: await presentOne(workspace, row), hookSecret };
  }

  const [updated] = await db
    .update(automations)
    .set(values)
    .where(trigger === null ? eq(automations.id, row.id) : stillHasTrigger(row.id, row.trigger))
    .returning();

  if (!updated) {
    await loadAutomation(workspace, row.id);
    throw conflict(
      "What wakes this automation changed while you were saving, so nothing was saved. Open it again and check before you save.",
    );
  }

  return { automation: await presentOne(workspace, updated), hookSecret };
};

export const pauseAutomation = async (workspace: WorkspaceContext, automationId: string) => {
  const row = await editable(workspace, automationId);

  if (row.pausedAt !== null) {
    return await presentOne(workspace, row);
  }

  return await presentOne(workspace, (await pauseQueue(db, row.id)) ?? row);
};

export const resumeAutomation = async (workspace: WorkspaceContext, automationId: string) => {
  const row = await editable(workspace, automationId);
  const makers = await membersAmong(db, workspace.workspaceId, [row.userId]);
  const { status } = automationStateOf(row, makers);

  if (status === "maker_left") {
    throw conflict(
      "Its maker is no longer a member of this workspace, so it can't run: delete it and set it up again.",
    );
  }

  if (status === "active") {
    return await presentOne(workspace, row);
  }

  const [resumed] = await db
    .update(automations)
    .set({ lastTickAt: new Date(), pausedAt: null })
    .where(eq(automations.id, row.id))
    .returning();

  return await presentOne(workspace, resumed ?? row);
};

export const deleteAutomation = async (workspace: WorkspaceContext, automationId: string) => {
  const row = await db.query.automations.findFirst({
    where: { id: automationId, workspaceId: workspace.workspaceId },
  });

  if (!row) {
    return false;
  }

  const refusal = editRefusal(workspace, row);

  if (refusal !== null) {
    throw forbidden(refusal);
  }

  const deleted = await db.delete(automations).where(eq(automations.id, row.id)).returning();

  return deleted.length > 0;
};
