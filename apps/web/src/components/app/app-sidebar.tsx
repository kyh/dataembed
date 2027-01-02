"use client";

import type { Layout } from "@repo/contract/layout/layout-schema";
import { byDefaultPlace } from "@repo/contract/layout/resolve-layout";
import { Field, FieldLabel } from "@repo/ui/components/field";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Switch } from "@repo/ui/components/switch";
import { useQuery } from "@tanstack/react-query";
import { useId } from "react";

import { LayoutJustMeChip } from "#/components/layout/just-me-chip.tsx";
import { LayoutEditorToolbar, useLayoutEditorContext } from "#/components/layout/layout-editor.tsx";
import { LayoutPlace } from "#/components/layout/layout-place.tsx";
import { orpc } from "#/orpc/client.ts";

import { useWorkspaceSlug } from "./workspace-slug.ts";

/** For the shell, inside `HydrateClient` with `workspaces.get` fetched, so it never fetches again. */
export const useWorkspaceName = () => {
  const slug = useWorkspaceSlug();
  const workspace = useQuery(orpc.workspaces.get.queryOptions({ input: { workspace: slug } }));

  return workspace.data?.workspace.name;
};

export const SidebarSectionsSkeleton = () => (
  <div className="flex flex-col gap-1.5 px-4 pt-3">
    <Skeleton className="h-5 w-32" />
    <Skeleton className="h-5 w-24" />
    <Skeleton className="h-5 w-28" />
  </div>
);

const barCandidates = (layout: Layout) =>
  layout.contributions
    .filter(
      (contribution) => contribution.default.place === "bar" && contribution.state === "available",
    )
    .toSorted(byDefaultPlace);

const BarSwitch = () => {
  const { dispatch, layout, mode } = useLayoutEditorContext();
  const id = useId();
  const [first] = barCandidates(layout);

  if (mode.kind !== "editing" || !first) {
    return null;
  }

  const bar = layout.places.find((place) => place.place === "bar");

  return (
    <div className="mt-4 px-2">
      <Field orientation="horizontal">
        <Switch
          id={id}
          size="sm"
          checked={(bar?.occupant ?? null) !== null}
          onCheckedChange={(checked) => {
            if (checked) {
              dispatch({ op: { id: first.id, op: "show" }, type: "op" });

              return;
            }

            for (const section of bar?.sections ?? []) {
              if (section.hiddenBy === null) {
                dispatch({ op: { id: section.id, op: "hide" }, type: "op" });
              }
            }
          }}
        />
        <FieldLabel htmlFor={id} variant="option">
          Ask the copilot from the bar
        </FieldLabel>
      </Field>
    </div>
  );
};

/** The rail, the sidebars and the chat bar as Customize edits them, in place of the sidebar. */
export const SidebarEditor = () => (
  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pt-2 pb-2">
    <LayoutEditorToolbar />
    <div className="px-2 pb-2 empty:hidden">
      <LayoutJustMeChip />
    </div>
    <LayoutPlace place="rail" context={{}} />
    <LayoutPlace place="sidebar" context={{}} />
    <BarSwitch />
  </div>
);
