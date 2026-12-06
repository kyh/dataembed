import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import type { Access } from "@repo/contract/access";
import { isIrreversible } from "@repo/contract/access";
import type { AgentToolInfo } from "@repo/contract/agent-catalog";
import {
  agentCatalog,
  callTitle,
  maskWriteOnly,
  ownInputOf,
  procedureAt,
} from "@repo/contract/agent-catalog";
import type { AllowanceAgent } from "@repo/contract/allowance/allowance-schema";
import type { PendingApprovalData } from "@repo/contract/approval/approval-schema";
import { APPROVAL_TTL_MS, PENDING_APPROVAL } from "@repo/contract/approval/approval-schema";
import { procedureNameOf } from "@repo/contract/procedure-path";
import type { JsonObject } from "@repo/contract/value/value-schema";
import { jsonObjectSchema, jsonValueSchema } from "@repo/contract/value/value-schema";
import type { SQL } from "@repo/db";
import { and, desc, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { approvals } from "@repo/db/drizzle-schema";

import { allowanceFor } from "../allowance/allowances.ts";
import { sealSecret } from "../crypto/secret-box.ts";
import type { CredentialPrincipal, ORPCContext } from "../orpc-context.ts";
import { isCredential } from "../orpc-context.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { AGENT_ACTOR_NAMES, credentialWorkspace } from "../workspace/workspace-context.ts";
import { affectedRecordsOf, outcomeOf } from "./approval-describers.ts";
import type { Ran } from "./approval-state.ts";
import {
  approvalAffectedRecordsAad,
  approvalInputAad,
  approvalResultAad,
  hashApprovalInput,
  STATUS_FILTERS,
} from "./approval-state.ts";

let toolsByAccess: ReadonlyMap<Access, AgentToolInfo> | null = null;

export const toolDeclaring = (access: Access) => {
  toolsByAccess ??= new Map(
    agentCatalog()
      .filter((tool) => isIrreversible(tool.access))
      .map((tool) => [tool.access, tool]),
  );

  return toolsByAccess.get(access);
};

const ownFields = (fields: JsonObject) =>
  Object.fromEntries(Object.entries(fields).filter(([key]) => key !== "workspace"));

interface Requester {
  agent: AllowanceAgent;
  columns: Pick<
    typeof approvals.$inferInsert,
    | "agentSessionId"
    | "apiKeyId"
    | "connectedAppId"
    | "requesterKind"
    | "requesterLabel"
    | "requesterScope"
    | "userId"
  >;
  same: SQL | undefined;
}

const requesterOf = async (principal: CredentialPrincipal) => {
  switch (principal.kind) {
    case "api_key": {
      const { id, name } = principal.key;

      return {
        agent: { apiKeyId: id, kind: "api_key" },
        columns: { apiKeyId: id, requesterKind: "api_key", requesterLabel: name },
        same: eq(approvals.apiKeyId, id),
      } satisfies Requester;
    }

    case "agent_session": {
      const { agentSessionId, sessionKind, userId } = principal;

      const person = await db.query.users.findFirst({
        columns: { name: true },
        where: { id: userId },
      });

      const name = AGENT_ACTOR_NAMES[sessionKind];
      const label = person ? `${name} via ${person.name}` : name;

      return {
        agent: { agentSessionId, kind: "agent_session" },
        columns: { agentSessionId, requesterKind: "agent_session", requesterLabel: label, userId },
        same: eq(approvals.agentSessionId, agentSessionId),
      } satisfies Requester;
    }

    case "connected_app": {
      const { connectedAppId, name } = principal.grant;
      const { scope } = credentialWorkspace(principal);

      return {
        agent: { connectedAppId, kind: "connected_app" },
        columns: {
          connectedAppId,
          requesterKind: "connected_app",
          requesterLabel: name,
          requesterScope: scope,
        },
        same: and(
          eq(approvals.connectedAppId, connectedAppId),
          eq(approvals.requesterScope, scope),
        ),
      } satisfies Requester;
    }

    default: {
      const exhaustive: never = principal;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const pendingApprovalError = (approval: PendingApprovalData["approval"]) =>
  new ORPCError(PENDING_APPROVAL, {
    data: { approval } satisfies PendingApprovalData,
    message: `This can't be undone, so it waits for an owner or admin of the workspace to approve it in dataembed (approval ${approval.id}: ${approval.summary}). It hasn't run; don't make the call again: approvals.get says whether it ran, and what it answered.`,
  });

interface Call {
  access: Access;
  context: ORPCContext;
  /** Agents' calls are JSON; anything else could be neither stored nor replayed, so it's refused. */
  input: unknown;
  workspace: WorkspaceContext;
}

interface RunningApproval {
  id: string;
  workspaceId: string;
  procedure: string;
}

/** Its answer can carry a secret (a minted key), so it's sealed for the one that asked. */
export const ranOf = async (
  { id, workspaceId, procedure }: RunningApproval,
  settled: PromiseSettledResult<unknown>,
) => {
  if (settled.status === "rejected") {
    if (settled.reason instanceof ORPCError) {
      return { error: settled.reason.message, state: "failed" } satisfies Ran;
    }

    console.error("[approvals] an approved change failed", settled.reason);

    return { error: "It failed unexpectedly.", state: "failed" } satisfies Ran;
  }

  const sealed = await sealSecret(
    JSON.stringify(settled.value) ?? "null",
    approvalResultAad(workspaceId, id),
  );

  const answer = jsonValueSchema.safeParse(settled.value);
  const outcome = answer.success ? outcomeOf(procedure, answer.data) : null;

  return { outcome, sealed, state: "succeeded" } satisfies Ran;
};

/** Best effort: the change has already run, so failing to save its outcome must not report it failed. */
export const saveRun = async ({ id, workspaceId }: RunningApproval, ran: Ran) => {
  try {
    await db
      .update(approvals)
      .set(
        ran.state === "succeeded"
          ? { error: null, outcome: ran.outcome, result: ran.sealed }
          : { error: ran.error, outcome: null, result: null },
      )
      .where(and(eq(approvals.workspaceId, workspaceId), eq(approvals.id, id)));
  } catch (error) {
    console.error(`[approvals] approval ${id} ran but its outcome went unsaved`, error);
  }
};

/** What the procedure answers past the gate: oRPC's `next()`, its output beside its context. */
type Run<T> = () => T | PromiseLike<T>;

const started = async <T>(run: Run<T>) => await run();

const outputOf = async (running: Promise<{ output: unknown }>) => {
  const { output } = await running;

  return output;
};

const runAllowed = async <T extends { output: unknown }>(
  approval: RunningApproval,
  run: Run<T>,
) => {
  const running = started(run);
  const [settled] = await Promise.allSettled([outputOf(running)]);

  try {
    await saveRun(approval, await ranOf(approval, settled));
  } catch (error) {
    console.error("[approvals] an allowed change's answer couldn't be sealed", error);
  }

  return await running;
};

/**
 * Holds an irreversible call by anything but a person signed in, unless an allowance lets its
 * asker make it: then it runs now, as asked, within the asker's own access. Input the procedure
 * refuses passes: the router's validation answers it, as for anyone.
 */
export const holdForApproval = async <T extends { output: unknown }>(
  { access, context, input, workspace }: Call,
  run: Run<T>,
) => {
  const { principal } = context;

  if (!isCredential(principal) || !isIrreversible(access)) {
    return await run();
  }

  const tool = toolDeclaring(access);

  if (!tool) {
    throw new ORPCError("INTERNAL_SERVER_ERROR", {
      message: "An irreversible operation open to agents isn't one of the agent tools.",
    });
  }

  const fields = jsonObjectSchema.safeParse(input);

  if (!fields.success) {
    throw new ORPCError("BAD_REQUEST", { message: "This operation takes a JSON object." });
  }

  const own = ownFields(fields.data);
  const procedure = procedureNameOf(tool.path);
  const inputHash = hashApprovalInput(own);

  if (context.approval !== undefined) {
    if (context.approval.procedure === procedure && context.approval.inputHash === inputHash) {
      return await run();
    }

    throw new ORPCError("FORBIDDEN", { message: "An approval runs only the change it approved." });
  }

  if (!ownInputOf(procedureAt(tool.path)).safeParse(own).success) {
    return await run();
  }

  const requester = await requesterOf(principal);
  const { workspaceId } = workspace;
  const allowance = await allowanceFor(workspaceId, requester.agent, procedure);
  const id = randomUUID();
  const now = new Date();

  const pendingAsk = async (executor: DbExecutor) => {
    const [asking] = await executor
      .select({ expiresAt: approvals.expiresAt, id: approvals.id, summary: approvals.summary })
      .from(approvals)
      .where(
        and(
          eq(approvals.workspaceId, workspaceId),
          eq(approvals.procedure, procedure),
          eq(approvals.inputHash, inputHash),
          requester.same,
          STATUS_FILTERS.pending(now),
        ),
      )
      .orderBy(desc(approvals.createdAt))
      .limit(1);

    return asking;
  };

  const askedAlready = allowance ? undefined : await pendingAsk(db);

  if (askedAlready) {
    throw pendingApprovalError({
      ...askedAlready,
      expiresAt: askedAlready.expiresAt.toISOString(),
    });
  }

  const summary = callTitle(tool, maskWriteOnly(tool, own));
  const affected = await affectedRecordsOf(workspace, procedure, own);

  const asked = {
    ...requester.columns,
    affectedRecords:
      affected === null
        ? null
        : await sealSecret(affected, approvalAffectedRecordsAad(workspaceId, id)),
    id,
    input: await sealSecret(JSON.stringify(own), approvalInputAad(workspaceId, id)),
    inputHash,
    procedure,
    summary,
    workspaceId,
  };

  if (allowance) {
    await db.insert(approvals).values({
      ...asked,
      decidedAt: now,
      decidedByUserId: allowance.createdByUserId,
      expiresAt: now,
      status: "allowed",
    });

    return await runAllowed({ id, procedure, workspaceId }, run);
  }

  const waiting = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`${workspaceId}:${procedure}:${inputHash}`}))`,
    );

    const asking = await pendingAsk(tx);

    if (asking) {
      return asking;
    }

    const expiresAt = new Date(now.getTime() + APPROVAL_TTL_MS);
    await tx.insert(approvals).values({ ...asked, expiresAt });

    return { expiresAt, id, summary };
  });

  throw pendingApprovalError({ ...waiting, expiresAt: waiting.expiresAt.toISOString() });
};
