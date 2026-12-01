import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access.ts";
import { activityIdsSchema } from "../activity/activity-schema.ts";
import { publicBase, workspaceBase } from "../base.ts";
import {
  listViewLinksInput,
  publishViewLinkInput,
  unlockViewLinkInput,
  viewLinkRefInput,
  viewLinkSchema,
} from "./view-link-schema.ts";

const writtenLink = z.object({ activityIds: activityIdsSchema, link: viewLinkSchema });

/** A view published read-only for anyone with its link: the records it shows leave the workspace. */
export const viewLinkContract = {
  list: workspaceBase
    .meta(
      openapi({
        description:
          "The workspace's public view links, newest first: each view's name, url, status (active, expired, revoked, or dead once its publisher is no longer an admin), expiry, row limit, password or not.",
        summary: "List public view links",
      }),
      access({ callers: "agents", kind: "read", scope: "admin" }),
    )
    .input(listViewLinksInput)
    .output(z.object({ links: z.array(viewLinkSchema) })),

  publish: workspaceBase
    .meta(
      openapi({
        description:
          "Publishes a view read-only at a public url that needs no account: its fields and sort as everyone sees it, its filters unless applyFilters is false, up to rowLimit records, read fresh on every visit. Anyone with the url reads those records, so it is held for approval. Revoke it with view_links_revoke.",
        summary: "Publish a view link",
      }),
      access({
        callers: "agents",
        invalidates: ["viewLinks", "activity"],
        irreversible: true,
        kind: "write",
        openWorld: true,
        scope: "admin",
      }),
    )
    .input(publishViewLinkInput)
    .output(writtenLink),

  revoke: workspaceBase
    .meta(
      openapi({
        description:
          "Closes a public view link at once; activity_undo with its activityIds opens it again (until it expires).",
        summary: "Revoke a view link",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: ["viewLinks", "activity"],
        kind: "write",
        scope: "admin",
      }),
    )
    .input(viewLinkRefInput)
    .output(writtenLink),

  unlock: publicBase
    .meta(
      openapi({
        description:
          "Checks a password-protected link's password; no credential needed. The right one sets the page's cookie (httpOnly, for this link's path, a day), so the link opens in this browser; false for a wrong password or a closed link.",
        summary: "Unlock a view link",
      }),
      access({ callers: "anyone", kind: "read" }),
    )
    .input(unlockViewLinkInput)
    .output(z.object({ unlocked: z.boolean().describe("False: the password is wrong") })),
};
