import { createHash } from "node:crypto";

import { PUBLIC_DEMO_SLUG } from "@repo/contract/workspace/workspace-paths";
import { and, eq, inArray, isNotNull, lt } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { agentSessions, aiSpend, dataSources } from "@repo/db/drizzle-schema";
import { workspaces } from "@repo/db/drizzle-schema-auth";

import type { RetiredRow } from "../agent/retire.ts";
import { purgeRetired, retiredColumns } from "../agent/retire.ts";
import { deploymentAgentRuntime } from "../agent/runtime.ts";
import type { DataSourceRow } from "../data-source/data-source-dto.ts";
import { addDemo, releaseSource } from "../data-source/data-sources.ts";
import type { RegisteredDemo } from "../plugin/registry.ts";
import { getPluginRegistry } from "../plugin/registry.ts";
import { MARKED, markedWorkspace } from "./public-demo-workspace.ts";

const PUBLIC_DEMO_ID = "demos/city-requests";

const STAGED_SLUG = "demo-staged";

const STAGED_FOR_MS = 10 * 60_000;

const CONNECTION_LIMIT = 20;

const markOf = (builtFrom: string) => JSON.stringify({ publicDemo: builtFrom });

const publicDemo = () => {
  const demo = getPluginRegistry().demos.find(({ id }) => id === PUBLIC_DEMO_ID);

  if (!demo) {
    throw new Error(`The public demo "${PUBLIC_DEMO_ID}" isn't one we ship.`);
  }

  return demo;
};

const fingerprintOf = ({ binding, declaration }: RegisteredDemo) =>
  createHash("sha256")
    .update(JSON.stringify([declaration, binding.sql, binding.template]))
    .digest("hex");

const remove = async (executor: DbExecutor, workspaceId: string) => {
  const sources = await executor
    .select()
    .from(dataSources)
    .where(eq(dataSources.workspaceId, workspaceId));

  await executor.delete(workspaces).where(and(eq(workspaces.id, workspaceId), MARKED));

  return sources;
};

const release = (sources: readonly DataSourceRow[]) => {
  for (const source of sources) {
    releaseSource(source);
  }
};

const removeAbandoned = async () => {
  const [abandoned] = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(
      and(
        eq(workspaces.slug, STAGED_SLUG),
        MARKED,
        lt(workspaces.createdAt, new Date(Date.now() - STAGED_FOR_MS)),
      ),
    );

  if (abandoned) {
    release(await remove(db, abandoned.id));
  }
};

const stage = async (name: string) => {
  await removeAbandoned();

  const [staged] = await db
    .insert(workspaces)
    .values({ createdAt: new Date(), metadata: markOf("staged"), name, slug: STAGED_SLUG })
    .onConflictDoNothing({ target: workspaces.slug })
    .returning({ id: workspaces.id });

  return staged ?? null;
};

const fill = async (workspaceId: string, demo: RegisteredDemo) => {
  const source = await addDemo(workspaceId, demo, {
    accessMode: "read_only",
    connectionLimit: CONNECTION_LIMIT,
  });

  const problem = source.connectionError ?? source.syncError;

  if (problem !== null || source.introspectedAt === null) {
    throw new Error(`The public demo wasn't built: ${problem ?? "its tables weren't read"}`);
  }
};

const threadsAtWork = async (executor: DbExecutor, workspaceId: string) =>
  await executor
    .select(retiredColumns)
    .from(agentSessions)
    .where(
      and(
        eq(agentSessions.workspaceId, workspaceId),
        inArray(agentSessions.status, ["starting", "running"]),
        isNotNull(agentSessions.eveSessionId),
      ),
    );

interface Replaced {
  sources: readonly DataSourceRow[];
  threads: readonly RetiredRow[];
}

const replace = async (tx: DbExecutor, liveId: string, workspaceId: string) => {
  const threads = await threadsAtWork(tx, liveId);
  await tx.update(aiSpend).set({ workspaceId }).where(eq(aiSpend.workspaceId, liveId));

  return { sources: await remove(tx, liveId), threads } satisfies Replaced;
};

const publish = async (workspaceId: string, mark: string) =>
  await db.transaction(async (tx) => {
    const [live] = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(and(eq(workspaces.slug, PUBLIC_DEMO_SLUG), MARKED))
      .for("update");

    const replaced = live
      ? await replace(tx, live.id, workspaceId)
      : ({ sources: [], threads: [] } satisfies Replaced);

    await tx
      .update(workspaces)
      .set({ metadata: mark, slug: PUBLIC_DEMO_SLUG })
      .where(eq(workspaces.id, workspaceId));

    return replaced;
  });

/**
 * Builds the public demo, and builds it again once a deploy ships other records or another
 * template. A new one is made aside and takes the old one's place in one transaction, so a visitor
 * never finds it half built. What visitors spent today goes over to it, so a rebuild gives no new
 * budget; their threads go with the old one.
 */
export const refreshPublicDemo = async () => {
  const demo = publicDemo();
  const mark = markOf(fingerprintOf(demo));
  const live = await markedWorkspace(PUBLIC_DEMO_SLUG);

  if (live?.metadata === mark) {
    return "current" as const;
  }

  const staged = await stage(demo.declaration.title);

  if (staged === null) {
    return "building" as const;
  }

  try {
    await fill(staged.id, demo);
    const replaced = await publish(staged.id, mark);
    release(replaced.sources);
    purgeRetired(deploymentAgentRuntime(), replaced.threads);
  } catch (error) {
    release(await remove(db, staged.id));
    throw error;
  }

  return "built" as const;
};
