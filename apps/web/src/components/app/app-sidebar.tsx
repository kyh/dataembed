"use client";

import type { Layout, LayoutTarget } from "@repo/contract/layout/layout-schema";
import { byDefaultPlace } from "@repo/contract/layout/resolve-layout";
import { Field, FieldLabel } from "@repo/ui/components/field";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Switch } from "@repo/ui/components/switch";
import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import type { ReactNode } from "react";

import { LayoutJustMeChip } from "#/components/layout/just-me-chip.tsx";
import {
  LayoutEditorProvider,
  LayoutEditorToolbar,
  useLayoutEditor,
  useLayoutEditorContext,
} from "#/components/layout/layout-editor.tsx";
import { LayoutPlace } from "#/components/layout/layout-place.tsx";
import { panelOptionsParser } from "#/components/layout/panel-options.ts";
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

const SHELL: LayoutTarget = { surface: "shell" };

const parseOptions = panelOptionsParser([]);

const SIDEBAR_COLUMN =
  "hidden w-60 shrink-0 flex-col overflow-hidden text-sidebar-foreground md:mb-2 md:flex";

const besideCandidates = (layout: Layout) =>
  layout.contributions
    .filter(
      (contribution) =>
        contribution.default.place === "beside" && contribution.state === "available",
    )
    .toSorted(byDefaultPlace);

const BesideSwitch = () => {
  const { dispatch, layout, mode } = useLayoutEditorContext();
  const id = useId();
  const [first] = besideCandidates(layout);

  if (mode.kind !== "editing" || !first) {
    return null;
  }

  const beside = layout.places.find((place) => place.place === "beside");

  return (
    <Field orientation="horizontal" className="mt-4 px-2">
      <Switch
        id={id}
        size="sm"
        checked={(beside?.occupant ?? null) !== null}
        onCheckedChange={(checked) => {
          if (checked) {
            dispatch({ op: { id: first.id, op: "show" }, type: "op" });

            return;
          }

          for (const section of beside?.sections ?? []) {
            if (section.hiddenBy === null) {
              dispatch({ op: { id: section.id, op: "hide" }, type: "op" });
            }
          }
        }}
      />
      <FieldLabel htmlFor={id} className="font-normal">
        Show the column beside the page
      </FieldLabel>
    </Field>
  );
};

/** The rail, the sidebars and beside as Customize edits them, in place of the sidebar. */
export const SidebarEditor = () => (
  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pt-2 pb-2">
    <LayoutEditorToolbar />
    <div className="px-2 pb-2 empty:hidden">
      <LayoutJustMeChip />
    </div>
    <LayoutPlace place="rail" context={{}} />
    <LayoutPlace place="sidebar" context={{}} />
    <BesideSwitch />
  </div>
);

/** The `tabs` frame's shell editor: one for the bar's Customize button and the column it edits in. */
export const ShellEditor = ({ children }: { children: ReactNode }) => {
  const editor = useLayoutEditor(SHELL, parseOptions);

  return <LayoutEditorProvider editor={editor}>{children}</LayoutEditorProvider>;
};

/** Under `ShellEditor`, while editing: the rail, the sidebars and beside, left of the page. */
export const ShellEditorColumn = () => {
  const { mode } = useLayoutEditorContext();

  return mode.kind === "editing" ? (
    <aside data-sidebar="" className={SIDEBAR_COLUMN}>
      <SidebarEditor />
    </aside>
  ) : null;
};
