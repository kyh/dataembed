"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import { authClient } from "@/auth/auth-client";
import { orpc } from "@/orpc/react";

import { authResult, isSlugTaken, refreshAfterRefusal } from "./auth-result";
import { changingWorkspace } from "./changing-workspace";
import { focusHeadingIfDropped } from "./use-focus-heading-when-controls-go";
import type { HeadingRef } from "./use-focus-heading-when-controls-go";
import { randomSlugSuffix, workspaceSlug } from "./workspace-slug";

/*
 * Workspace changes go through better-auth's organization endpoints. Opening another workspace
 * (switching, creating, deleting this one) ends in a full page load of /home: the tab's queries,
 * router cache and workspace header (`TabWorkspace`) all belong to the workspace it showed.
 */

const openHome = () => {
  window.location.assign("/home");
};

/** Makes another of the person's workspaces the active one, then opens it. */
export const useSwitchWorkspace = () =>
  useMutation({
    mutationFn: (organizationId: string) =>
      changingWorkspace(async () =>
        authResult(
          await authClient.organization.setActive({ organizationId }),
          "Couldn't open that workspace.",
        ),
      ),
    onSuccess: openHome,
  });

const createOrganization = (name: string) =>
  authClient.organization.create({ name, slug: workspaceSlug(name, randomSlugSuffix()) });

/**
 * Creates a workspace the person owns and opens it; its first `workspace.get` sets up People,
 * Companies and Deals. A slug collision is retried once with a new random suffix.
 */
export const useCreateWorkspace = () =>
  useMutation({
    mutationFn: (name: string) =>
      // better-auth makes the new workspace the active one as it creates it.
      changingWorkspace(async () => {
        const first = await createOrganization(name);
        const result =
          first.error && isSlugTaken(first.error) ? await createOrganization(name) : first;
        const created = authResult(result, "Couldn't create the workspace.");
        if (!created) {
          throw new Error("Couldn't create the workspace.");
        }
        // This only makes sure of it.
        await authClient.organization.setActive({ organizationId: created.id });
        return created;
      }),
    onSuccess: openHome,
  });

/**
 * A rename or delete refused because the viewer's standing changed (they were made a member, say)
 * re-reads the workspace and their role in it, so the page stops offering what they can't do.
 * Focus that drops as the form or the dialog goes moves to the page's heading (`headingRef`).
 */
const refreshWorkspaceAfterRefusal = (queryClient: QueryClient, headingRef: HeadingRef) =>
  refreshAfterRefusal(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: orpc.workspace.get.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.workspace.members.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.workspace.list.key() }),
    ]);
    await focusHeadingIfDropped(headingRef);
  });

/** Renames the workspace; the sidebar and the switcher read the new name. */
export const useRenameWorkspace = (organizationId: string, headingRef: HeadingRef) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) =>
      authResult(
        await authClient.organization.update({ data: { name }, organizationId }),
        "Couldn't rename the workspace.",
      ),
    onError: refreshWorkspaceAfterRefusal(queryClient, headingRef),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: orpc.workspace.get.key() }),
        queryClient.invalidateQueries({ queryKey: orpc.workspace.list.key() }),
      ]);
    },
  });
};

/**
 * Deletes the workspace and everything in it, then opens home: the server opens another of the
 * person's workspaces, or a new personal one when this was their last.
 */
export const useDeleteWorkspace = (organizationId: string, headingRef: HeadingRef) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      changingWorkspace(async () =>
        authResult(
          await authClient.organization.delete({ organizationId }),
          "Couldn't delete the workspace.",
        ),
      ),
    onError: refreshWorkspaceAfterRefusal(queryClient, headingRef),
    onSuccess: openHome,
  });
};
