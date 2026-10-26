import { ORPCError } from "@orpc/client";
import { z } from "zod";

import { STALE_WORKSPACE_REASON } from "@repo/contract/workspace/workspace-contract";

/** The server's own words for a stale tab, so a call held by the browser fails as it would. */
export const STALE_TAB_MESSAGE =
  "This tab shows a different workspace than the one you're signed in to now. Reload the page.";

const staleWorkspaceData = z.object({ reason: z.literal(STALE_WORKSPACE_REASON) });

/**
 * The CONFLICT the server answers a tab with when the tab shows another workspace than the one
 * its session acts in now (`WORKSPACE_HEADER`), with the same `data.reason`.
 */
export const staleWorkspaceError = () =>
  new ORPCError("CONFLICT", {
    data: { reason: STALE_WORKSPACE_REASON },
    message: STALE_TAB_MESSAGE,
  });

/**
 * True for that refusal, told apart from every other CONFLICT (a taken slug, a data source's
 * name) by its `data.reason`: only this one means the tab is out of date.
 */
export const isStaleWorkspaceError = (error: Error): boolean =>
  error instanceof ORPCError &&
  error.code === "CONFLICT" &&
  staleWorkspaceData.safeParse(error.data).success;
