import { and, eq, gt, isNull, or, sql } from "@repo/db";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { viewLinks } from "@repo/db/drizzle-schema";

/**
 * The names of a view's links that are open, or would open again if their publisher became an
 * admin again: neither revoked nor expired. Deleting the view would close them for good.
 */
export const openViewLinkNamesOf = async (tx: DbExecutor, workspaceId: string, viewId: string) => {
  const rows = await tx
    .select({ name: viewLinks.name })
    .from(viewLinks)
    .where(
      and(
        eq(viewLinks.workspaceId, workspaceId),
        eq(viewLinks.viewId, viewId),
        isNull(viewLinks.revokedAt),
        or(isNull(viewLinks.expiresAt), gt(viewLinks.expiresAt, sql`now()`)),
      ),
    )
    .orderBy(viewLinks.createdAt);

  return rows.map((row) => row.name);
};
