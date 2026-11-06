import { oc, type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { access } from "../access";
import type { Layout, LayoutRevision } from "./layout-schema";
import {
  layoutHistoryInput,
  layoutTargetInput,
  restoreLayoutInput,
  updateLayoutInput,
} from "./layout-schema";

export const layoutContract = {
  get: oc
    .meta(
      openapi({
        description:
          "Reads how a page's sections are arranged: surface shell (the sidebar and the side panel), home (the home page) or record (an object's record page: give object). Each slot lists its sections in order (id, title, options with attributes by slug, hidden and hiddenBy, optionsFrom: whose options apply); offered lists sections that can be added, optionsSchemas what each one's options take, revisions each layer's revision (layouts_update takes it back) and diagnostics what a stored change no longer applies to.",
        summary: "Get a page layout",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "read",
        role: "member",
        scope: "schema:read",
      }),
    )
    .input(layoutTargetInput)
    .output(type<{ layout: Layout }>()),

  history: oc
    .meta(
      openapi({
        description:
          "Lists a layer's saved versions of a page layout, newest first (the last 50 are kept): who changed it, when, and what (its ops, or the version a restore brought back). layouts_restore makes one current again.",
        summary: "List a layout's versions",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "read",
        role: "member",
        scope: "schema:read",
      }),
    )
    .input(layoutHistoryInput)
    .output(type<{ revisions: LayoutRevision[] }>()),

  restore: oc
    .meta(
      openapi({
        description:
          "Makes an earlier version of a layer of a page layout current again, as a new version, so it can be undone too. Give the layer's current revision (from layouts_get) and the version to bring back (to, from layouts_history).",
        summary: "Restore a page layout",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "write",
        role: "member",
        scope: "schema:write",
      }),
    )
    .input(restoreLayoutInput)
    .output(type<{ layout: Layout }>()),

  update: oc
    .meta(
      openapi({
        description:
          "Changes a page layout for everyone or only for the person you act for (audience): ops hide, show, move, configure or reset sections, named by id as layouts_get lists them; a reset is a new revision, so layouts_restore undoes it. Give that layer's revision as layouts_get returned it: when the layout changed since, the call is refused, so read it again and apply the change to it. Options name attributes by slug.",
        summary: "Change a page layout",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "write",
        role: "member",
        scope: "schema:write",
      }),
    )
    .input(updateLayoutInput)
    .output(type<{ layout: Layout }>()),
};
