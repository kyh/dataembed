"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import { client, orpc } from "@/orpc/react";

import { changingWorkspace } from "./changing-workspace";
import { refreshAfterRefusal } from "./team-refusals";
import { focusHeadingIfDropped } from "./use-focus-heading-when-controls-go";
import type { HeadingRef } from "./use-focus-heading-when-controls-go";

/*
 * Workspace changes go through the `workspace.*` procedures. Opening another workspace (switching,
 * creating, deleting this one) ends in a full page load of /home: the tab's queries, router cache
 * and workspace header (`TabWorkspace`) all belong to the workspace it showed.
 */

const openHome = () => {
  window.location.assign("/home");
};

/** Makes another of the person's workspaces the session's, then opens it. */
export const useSwitchWorkspace = () =>
  useMutation({
    mutationFn: (organizationId: string) =>
      changingWorkspace((moving) => client.workspace.switch({ id: organizationId }, moving)),
    onSuccess: openHome,
  });

/**
 * Creates a workspace the person owns and opens it (the session moves to it); its first
 * `workspace.get` sets up People, Companies and Deals.
 */
export const useCreateWorkspace = () =>
  useMutation({
    mutationFn: (name: string) =>
      changingWorkspace((moving) => client.workspace.create({ name }, moving)),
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
export const useRenameWorkspace = (headingRef: HeadingRef) => {
  const queryClient = useQueryClient();
  return useMutation(
    orpc.workspace.rename.mutationOptions({
      onError: refreshWorkspaceAfterRefusal(queryClient, headingRef),
      onSuccess: () =>
        Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.workspace.get.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.workspace.list.key() }),
        ]),
    }),
  );
};

/**
 * Deletes the workspace and everything in it, confirmed with its name as the owner typed it
 * (`confirmName`), then opens home: the server opens another of the person's workspaces, or a new
 * personal one when this was their last.
 */
export const useDeleteWorkspace = (headingRef: HeadingRef) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (confirmName: string) =>
      changingWorkspace((moving) => client.workspace.delete({ confirmName }, moving)),
    onError: refreshWorkspaceAfterRefusal(queryClient, headingRef),
    onSuccess: openHome,
  });
};
