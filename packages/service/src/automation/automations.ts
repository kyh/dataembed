import { randomBytes } from "node:crypto";

import { lowerScope } from "@repo/contract/access";
import type {
  AutomationTrigger,
  StoredTrigger,
  createAutomationInput,
  updateAutomationInput,
} from "@repo/contract/automation/automation-schema";
import { isUuid } from "@repo/contract/crm/ref-schema";
import { displayName } from "@repo/contract/workspace/display-name";
import { and, asc, count, desc, eq, inArray, isNull, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { agentSession, attribute, automation, crmObject, mcpServer } from "@repo/db/drizzle-schema";
import { user } from "@repo/db/drizzle-schema-auth";
import type { z } from "zod";

import { APP_URL } from "../auth/app-url";
import { badRequest, forbidden, notFound } from "../crm/errors";
import { loadAttributeRows, requireObjectRow, resolveAttributes } from "../crm/metadata";
import { presentJobRows } from "../job/jobs";
import { adminRefusal } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { AutomationRow } from "./automation-runs";
import { hookSecretHash, queuedCount, triggerOf } from "./automation-runs";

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
      const object = await requireObjectRow(db, workspace.organizationId, trigger.object);
      const attributes = await loadAttributeRows(db, workspace.organizationId, object.id);
      const fields = resolveAttributes(object.labelPlural, attributes, trigger.fields);

      return {
        attributeIds: fields.map((field) => field.id),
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
      throw trigger satisfies never;
    }
  }
};

const connectionIdsOf = async (workspace: WorkspaceContext, refs: readonly string[]) => {
  if (refs.length === 0) {
    return [];
  }

  const ids = refs.filter(isUuid);

  const rows = await db
    .select({ id: mcpServer.id, name: mcpServer.name })
    .from(mcpServer)
    .where(
      and(
        eq(mcpServer.organizationId, workspace.organizationId),
        or(
          inArray(mcpServer.name, [...refs]),
          ids.length === 0 ? undefined : inArray(mcpServer.id, ids),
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
  attributes: Map<string, string>;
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

  const attributeIds = [
    ...new Set(
      triggers.flatMap((trigger) => (trigger.kind === "records" ? trigger.attributeIds : [])),
    ),
  ];

  const serverIds = [...new Set(rows.flatMap((row) => row.connectionIds))];
  const ownerIds = [...new Set(rows.flatMap((row) => (row.userId === null ? [] : [row.userId])))];

  const [objects, attributes, servers, owners] = await Promise.all([
    objectIds.length === 0
      ? []
      : db
          .select({ id: crmObject.id, label: crmObject.labelPlural, slug: crmObject.slug })
          .from(crmObject)
          .where(inArray(crmObject.id, objectIds)),
    attributeIds.length === 0
      ? []
      : db
          .select({ id: attribute.id, label: attribute.label })
          .from(attribute)
          .where(inArray(attribute.id, attributeIds)),
    serverIds.length === 0
      ? []
      : db
          .select({ id: mcpServer.id, name: mcpServer.name })
          .from(mcpServer)
          .where(inArray(mcpServer.id, serverIds)),
    ownerIds.length === 0
      ? []
      : db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, ownerIds)),
  ]);

  return {
    attributes: new Map(attributes.map((row) => [row.id, row.label])),
    objects: new Map(objects.map((row) => [row.id, row])),
    owners: new Map(owners.map((row) => [row.id, row.name])),
    servers: new Map(servers.map((row) => [row.id, row.name])),
  } satisfies Lookups;
};

const triggerDto = (row: AutomationRow, lookups: Lookups) => {
  const trigger = triggerOf(row);

  switch (trigger.kind) {
    case "records": {
      return {
        fields: trigger.attributeIds.map((id) => ({
          id,
          label: lookups.attributes.get(id) ?? "(deleted field)",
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
      throw trigger satisfies never;
    }
  }
};

const lastRunsOf = async (workspace: WorkspaceContext, rows: readonly AutomationRow[]) => {
  if (rows.length === 0) {
    return new Map<string, Awaited<ReturnType<typeof presentJobRows>>[number]>();
  }

  const runs = await db
    .selectDistinctOn([agentSession.automationId])
    .from(agentSession)
    .where(
      and(
        inArray(
          agentSession.automationId,
          rows.map((row) => row.id),
        ),
        isNull(agentSession.deletedAt),
      ),
    )
    .orderBy(agentSession.automationId, desc(agentSession.createdAt));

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
  const [lookups, lastRuns] = await Promise.all([lookupsFor(rows), lastRunsOf(workspace, rows)]);

  return rows.map((row) => ({
    canEdit: editRefusal(workspace, row) === null,
    connections: row.connectionIds.flatMap((id) => {
      const name = lookups.servers.get(id);

      return name === undefined ? [] : [{ id, name }];
    }),
    createdAt: row.createdAt.toISOString(),
    id: row.id,
    lastRun: lastRuns.get(row.id) ?? null,
    name: row.name,
    owner: row.userId === null ? null : (lookups.owners.get(row.userId) ?? null),
    prompt: row.prompt,
    queued: queuedCount(row),
    scope: row.scope,
    status: row.pausedAt === null ? ("active" as const) : ("paused" as const),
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
  const row = await db.query.automation.findFirst({
    where: { id: automationId, organizationId: workspace.organizationId },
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
    .from(automation)
    .where(eq(automation.organizationId, workspace.organizationId))
    .orderBy(asc(automation.createdAt), asc(automation.id));

  return present(workspace, rows);
};

export const getAutomation = async (workspace: WorkspaceContext, automationId: string) => {
  const row = await loadAutomation(workspace, automationId);

  const runs = await db
    .select()
    .from(agentSession)
    .where(and(eq(agentSession.automationId, row.id), isNull(agentSession.deletedAt)))
    .orderBy(desc(agentSession.createdAt), desc(agentSession.id))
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
    .from(automation)
    .where(eq(automation.organizationId, workspace.organizationId));

  if ((counted?.n ?? 0) >= MAX_AUTOMATIONS) {
    throw badRequest(`A workspace has at most ${MAX_AUTOMATIONS} automations: delete one first.`);
  }

  const [trigger, connectionIds] = await Promise.all([
    storedTriggerOf(workspace, input.trigger),
    connectionIdsOf(workspace, input.connections),
  ]);

  const hookSecret = trigger.kind === "webhook" ? newHookSecret() : null;

  const [row] = await db
    .insert(automation)
    .values({
      connectionIds: [...new Set(connectionIds)],
      hookSecretHash: hookSecret === null ? null : hookSecretHash(hookSecret),
      name: displayName(input.name, input.name.length),
      organizationId: workspace.organizationId,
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
  const row = await editable(workspace, input.automation);
  const before = triggerOf(row);

  const [trigger, connectionIds] = await Promise.all([
    input.trigger === undefined ? null : storedTriggerOf(workspace, input.trigger),
    input.connections === undefined ? null : connectionIdsOf(workspace, input.connections),
  ]);

  const hookSecret =
    trigger?.kind === "webhook" && before.kind !== "webhook" ? newHookSecret() : null;

  const values: Partial<typeof automation.$inferInsert> = {};

  if (trigger !== null) {
    values.trigger = trigger;
    values.queue = [];
    values.queueOverflow = 0;
    values.lastTickAt = null;
    values.hookSecretHash = trigger.kind === "webhook" ? row.hookSecretHash : null;
  }

  if (hookSecret !== null) {
    values.hookSecretHash = hookSecretHash(hookSecret);
  }

  if (connectionIds !== null) {
    values.connectionIds = [...new Set(connectionIds)];
  }

  if (input.name !== undefined) {
    values.name = input.name;
  }

  if (input.prompt !== undefined) {
    values.prompt = input.prompt;
  }

  if (Object.keys(values).length === 0) {
    return { automation: await presentOne(workspace, row), hookSecret };
  }

  const [updated] = await db
    .update(automation)
    .set(values)
    .where(eq(automation.id, row.id))
    .returning();

  if (!updated) {
    throw notFound(NO_SUCH_AUTOMATION);
  }

  return { automation: await presentOne(workspace, updated), hookSecret };
};

export const pauseAutomation = async (workspace: WorkspaceContext, automationId: string) => {
  const row = await editable(workspace, automationId);

  if (row.pausedAt !== null) {
    return presentOne(workspace, row);
  }

  const [paused] = await db
    .update(automation)
    .set({ pausedAt: new Date(), queue: [], queueOverflow: 0 })
    .where(eq(automation.id, row.id))
    .returning();

  return presentOne(workspace, paused ?? row);
};

export const resumeAutomation = async (workspace: WorkspaceContext, automationId: string) => {
  const row = await editable(workspace, automationId);

  if (row.pausedAt === null) {
    return presentOne(workspace, row);
  }

  const [resumed] = await db
    .update(automation)
    .set({ lastTickAt: new Date(), pausedAt: null })
    .where(eq(automation.id, row.id))
    .returning();

  return presentOne(workspace, resumed ?? row);
};

export const deleteAutomation = async (workspace: WorkspaceContext, automationId: string) => {
  const row = await db.query.automation.findFirst({
    where: { id: automationId, organizationId: workspace.organizationId },
  });

  if (!row) {
    return false;
  }

  const refusal = editRefusal(workspace, row);

  if (refusal !== null) {
    throw forbidden(refusal);
  }

  const deleted = await db.delete(automation).where(eq(automation.id, row.id)).returning();

  return deleted.length > 0;
};
