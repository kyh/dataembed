import { and, eq, gt, isNull, or, sql } from "@repo/db";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { viewLinks } from "@repo/db/drizzle-schema";

/**
 * A link that is open, or would open again if its publisher became an admin again: neither
 * revoked nor expired.
 */
export const viewLinkIsOpen = () =>
  and(
    isNull(viewLinks.revokedAt),
    or(isNull(viewLinks.expiresAt), gt(viewLinks.expiresAt, sql`now()`)),
  );

/** The names of a view's open links: deleting the view would close them for good. */
export const openViewLinkNamesOf = async (tx: DbExecutor, workspaceId: string, viewId: string) => {
  const rows = await tx
    .select({ name: viewLinks.name })
    .from(viewLinks)
    .where(
      and(eq(viewLinks.workspaceId, workspaceId), eq(viewLinks.viewId, viewId), viewLinkIsOpen()),
    )
    .orderBy(viewLinks.createdAt);

  return rows.map((row) => row.name);
};
