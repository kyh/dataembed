import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access, AGENT_READ, agentWrite, VISITOR_READ } from "../access.ts";
import type { InvalidationTarget } from "../access.ts";
import { sessionBase, workspaceProcedure } from "../base.ts";
import { describeWorkspaceInput, workspaceDescriptionSchema } from "./describe-schema.ts";
import { installDocumentInput, workspaceDocumentSchema } from "./workspace-document.ts";
import {
  deleteWorkspaceInput,
  workspaceListSchema,
  workspaceNameInput,
  workspaceSchema,
  workspaceSummarySchema,
} from "./workspace-schema.ts";

const SIDEBAR_MENU = "People do it from the sidebar's workspace menu.";

export const MEMBERSHIP_READS = [
  "workspaces.get",
  "members.list",
  "invitations.list",
  "workspaces.list",
] as const satisfies readonly InvalidationTarget[];

const DOCUMENT_WRITES = [
  "objects",
  "records",
  "layouts",
  "plugins",
  "actions",
  "activity",
] as const satisfies readonly InvalidationTarget[];

export const workspaceContract = {
  create: sessionBase
    .meta(
      openapi({
        description:
          "Creates an empty workspace the signed-in person owns, with no data source yet. The answer names it, with its slug: its pages are at /<slug>.",
        summary: "Create a workspace",
      }),
      access({
        callers: "people",
        invalidates: ["workspaces.list"],
        irreversible: true,
        kind: "write",
        reason: `It creates another workspace, which a credential bound to this one could never act in. ${SIDEBAR_MENU}`,
      }),
    )
    .input(workspaceNameInput)
    .output(z.object({ workspace: workspaceSchema })),

  delete: workspaceProcedure({
    summary: "Delete the workspace",
    description:
      "Deletes the workspace for everyone, with its members, invitations, API keys, objects, views and settings, and drops its demo database; connected databases aren't touched. confirmName must be its name as workspaces_get shows it, or nothing happens. The calling credential stops working with it.",
    access: agentWrite("admin", MEMBERSHIP_READS, {
      destructive: true,
      irreversible: true,
      leavesWorkspace: true,
      ownerOnly: true,
    }),
  })
    .input(deleteWorkspaceInput)
    .output(z.object({ deleted: z.literal(true) })),

  describe: workspaceProcedure({
    summary: "Describe the workspace",
    description:
      "Call this first. Every object with its fields (slug, type, filter, select options, the object a reference points at; hidden ones and ones whose column went missing flagged), whether it's keyless, its saved views and data source, and which record writes it takes (writes: create, update, delete; writeRefusal says why not: no_key → objects_set_key; source_read_only, not_permitted → an admin or the database's grants; table_missing, relation_read_only → none; read_scope → you act with read scope, as a viewer or a read key); the data sources; the plugin actions you can run; each filter's operators and what relative dates match; the view types views_create takes. Name objects and fields by these slugs. Long descriptions, AI prompts and option lists are shortened (named in truncated): pass object for one object in full. Not its name, members or activity (workspaces_get, members_list, activity_list).",
    access: VISITOR_READ,
  })
    .input(describeWorkspaceInput)
    .output(workspaceDescriptionSchema),

  export: workspaceProcedure({
    summary: "Export the workspace",
    description:
      "Everyone's config as one workspace document: object names, icons and order, field names and displays, views, page arrangements, the theme and workspace plugins, objects and fields by slug. Nobody's own (Just me) changes are in it, and no records. workspaces_install applies one to this workspace or another whose objects fit.",
    access: AGENT_READ,
  }).output(workspaceDocumentSchema),

  get: workspaceProcedure({
    summary: "Get the workspace",
    description:
      "Returns the workspace: its name, your role and how many objects and data sources it has (not the schema: workspaces_describe; not its activity: activity_list).",
    access: VISITOR_READ,
  }).output(workspaceSummarySchema),

  install: workspaceProcedure({
    summary: "Install a workspace document",
    description:
      'Applies a workspace document (as workspaces_export writes it, or a template written over slots: {"$object":"deal"} and {"$field":"deal.amount"} bound with bindings {"deal":"opportunities","deal.amount":"value"}) for everyone: object and field settings, views (one of the same name on the same object is replaced), workspace plugins (one of the same id is replaced), page arrangements and the theme. What it leaves out is kept. It checks every object, field, view and plugin before changing anything; undoing its activityIds reverts all but the views it created.',
    access: agentWrite("admin", DOCUMENT_WRITES),
  })
    .input(installDocumentInput)
    .output(z.object({ activityIds: z.array(z.string()) })),

  leave: workspaceProcedure({
    summary: "Leave the workspace",
    description:
      "Ends the membership of the person the call acts for, and revokes every API key they made and app they connected in the workspace, this call's credential included: it gets this answer, and its next call is refused. The workspace's only owner can't leave.",
    access: agentWrite("write", MEMBERSHIP_READS, {
      destructive: true,
      forOneself: true,
      irreversible: true,
      leavesWorkspace: true,
    }),
  }).output(z.object({ left: z.literal(true) })),

  list: sessionBase
    .meta(
      openapi({
        description: "The workspaces the signed-in person belongs to, with their role in each.",
        summary: "List my workspaces",
      }),
      access({
        callers: "people",
        kind: "read",
        reason: `It lists the person's other workspaces, which a credential bound to this one can't act in. ${SIDEBAR_MENU}`,
      }),
    )
    .input(z.object({}))
    .output(workspaceListSchema),

  setName: workspaceProcedure({
    summary: "Rename the workspace",
    description: "Renames the workspace (one line of at most 60 characters).",
    access: agentWrite("admin", MEMBERSHIP_READS, { idempotent: true, irreversible: true }),
  })
    .input(workspaceNameInput)
    .output(z.object({ workspace: workspaceSchema })),
};
