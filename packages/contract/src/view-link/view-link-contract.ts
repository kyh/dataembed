import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access, agentWrite } from "../access.ts";
import { activityIdsSchema } from "../activity/activity-schema.ts";
import { publicBase, workspaceProcedure } from "../base.ts";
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
  list: workspaceProcedure({
    summary: "List public view links",
    description:
      "The workspace's public view links, newest first: each view's name, url, status (active, expired, revoked, or dead once its publisher is no longer an admin), expiry, row limit, password or not.",
    access: { callers: "agents", kind: "read", scope: "admin" },
  })
    .input(listViewLinksInput)
    .output(z.object({ links: z.array(viewLinkSchema) })),

  publish: workspaceProcedure({
    summary: "Publish a view link",
    description:
      "Publishes a view read-only at a public url that needs no account: its fields and sort as everyone sees it, its filters unless applyFilters is false, up to rowLimit records, read fresh on every visit. Anyone with the url reads those records, so it is held for approval. Revoke it with view_links_revoke.",
    access: agentWrite("admin", ["viewLinks", "activity"], { irreversible: true, openWorld: true }),
  })
    .input(publishViewLinkInput)
    .output(writtenLink),

  revoke: workspaceProcedure({
    summary: "Revoke a view link",
    description:
      "Closes a public view link at once; activity_undo with its activityIds opens it again (until it expires).",
    access: agentWrite("admin", ["viewLinks", "activity"], { idempotent: true }),
  })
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
