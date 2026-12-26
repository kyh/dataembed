import { PUBLIC_DEMO_SLUG } from "@repo/contract/workspace/workspace-paths";
import { and, eq, like } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { workspaces } from "@repo/db/drizzle-schema-auth";

// WARNING: Only our own workspace is marked: a read or a rebuild that skips MARKED can reach a person's.
export const MARKED = like(workspaces.metadata, '{"publicDemo":%');

export const markedWorkspace = async (slug: string) => {
  const [row] = await db
    .select({ id: workspaces.id, metadata: workspaces.metadata })
    .from(workspaces)
    .where(and(eq(workspaces.slug, slug), MARKED));

  return row ?? null;
};

/** The workspace anyone may read, or null until it is first built. */
export const publicDemoWorkspaceId = async () => {
  const live = await markedWorkspace(PUBLIC_DEMO_SLUG);

  return live?.id ?? null;
};
