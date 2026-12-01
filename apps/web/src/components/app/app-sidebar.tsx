"use client";

import type { Layout, LayoutTarget, ResolvedSection } from "@repo/contract/layout/layout-schema";
import { byDefaultPlace } from "@repo/contract/layout/resolve-layout";
import { Field, FieldLabel } from "@repo/ui/components/field";
import { Icon } from "@repo/ui/components/icon";
import { Kbd } from "@repo/ui/components/kbd";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Switch } from "@repo/ui/components/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { useQuery } from "@tanstack/react-query";
import { SearchIcon } from "lucide-react";
import { Suspense, useId } from "react";
import type { ReactNode } from "react";

import { CustomizeButton } from "#/components/layout/customize-button.tsx";
import { LayoutJustMeChip } from "#/components/layout/just-me-chip.tsx";
import {
  LayoutEditorProvider,
  LayoutEditorToolbar,
  useLayoutEditor,
  useLayoutEditorContext,
} from "#/components/layout/layout-editor.tsx";
import { LayoutPlace, SectionPanel } from "#/components/layout/layout-place.tsx";
import { panelOptionsParser } from "#/components/layout/panel-options.ts";
import { SHORTCUTS } from "#/lib/shortcuts.ts";
import { orpc } from "#/orpc/client.ts";

import { useOpenCommandMenu } from "./command-menu.tsx";
import { NavStyleContext } from "./nav-style-context.ts";
import { useSidebar } from "./sidebar-provider.tsx";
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

const RAIL_BUTTON =
  "flex size-9 items-center justify-center rounded-[10px] text-muted-foreground outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-[18px] aria-pressed:bg-fill-selected aria-pressed:text-foreground";

const RailTip = ({ children, title }: { children: ReactNode; title: string }) => (
  <Tooltip>
    <TooltipTrigger render={<div className="flex" />}>{children}</TooltipTrigger>
    <TooltipContent side="right">{title}</TooltipContent>
  </Tooltip>
);

const RailButton = ({
  onSelect,
  open,
  section,
}: {
  onSelect: () => void;
  open: boolean;
  section: ResolvedSection;
}) => (
  <RailTip title={section.title}>
    <button
      type="button"
      aria-label={section.title}
      aria-pressed={open}
      onClick={onSelect}
      className={RAIL_BUTTON}
    >
      <Icon name={section.icon} />
    </button>
  </RailTip>
);

const railSections = (layout: Layout) =>
  layout.places.find((place) => place.place === "rail")?.sections.filter((s) => s.shown) ?? [];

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

type ShellNavVariant = "sheet" | "window";

interface ShellNavigationProps {
  /** The account's menu: at the rail's foot in the window, under the sidebar in the sheet. */
  user: ReactNode;
  variant: ShellNavVariant;
}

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

const SidebarSearch = () => {
  const openCommandMenu = useOpenCommandMenu();
  const hint = useHotkeyLabel(SHORTCUTS.commandMenu.defaultHotkey);

  return (
    <button
      type="button"
      onClick={openCommandMenu}
      className="group flex h-7.5 w-full items-center gap-2 rounded-lg px-2 text-(length:--ui-text) font-medium text-muted-foreground outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0"
    >
      <SearchIcon strokeWidth={1.5} />
      <span className="flex-1 text-left">Search</span>
      <Kbd className="invisible h-5 border border-foreground/10 bg-fill-selected text-[10px] group-hover:visible group-focus-visible:visible">
        {hint}
      </Kbd>
    </button>
  );
};

const OpenSidebar = ({ section }: { section: ResolvedSection | null }) => (
  <div className="flex min-h-0 flex-1 flex-col">
    <div className="flex flex-col gap-px p-2">
      <SidebarSearch />
    </div>
    {section ? (
      <>
        <h2 className="mt-1 flex h-7 shrink-0 items-center px-4 text-(length:--ui-text) font-medium text-muted-foreground">
          {section.title}
        </h2>
        <nav
          aria-label={section.title}
          className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2 pb-2"
        >
          <SectionPanel context={{}} section={section} />
        </nav>
      </>
    ) : null}
    <div className="sticky bottom-0 mt-auto hidden p-2 md:block">
      <CustomizeButton label="Customize sidebar" />
    </div>
  </div>
);

const ShellNavigationBody = ({ user, variant }: ShellNavigationProps) => {
  const { layout, mode } = useLayoutEditorContext();
  const { collapsed, open, select, sidebars } = useSidebar();
  const editing = mode.kind === "editing";

  const buttons = (
    <NavStyleContext value="rail">
      {railSections(layout).map((section) => (
        <RailTip key={section.id} title={section.title}>
          <SectionPanel context={{}} section={section} />
        </RailTip>
      ))}
      {sidebars.map((section) => (
        <RailButton
          key={section.id}
          section={section}
          open={section.id === open?.id && (variant === "sheet" || !collapsed)}
          onSelect={() => {
            select(section.id);
          }}
        />
      ))}
    </NavStyleContext>
  );

  const sidebar = editing ? <SidebarEditor /> : <OpenSidebar section={open} />;

  if (variant === "sheet") {
    return (
      <>
        <nav aria-label="Rail" className="flex flex-wrap gap-1 border-b border-sidebar-border p-2">
          {buttons}
        </nav>
        {sidebar}
        <div className="border-t border-sidebar-border p-1.5">{user}</div>
      </>
    );
  }

  return (
    <>
      <nav
        aria-label="Rail"
        data-shell-nav=""
        className="hidden w-13 shrink-0 flex-col items-center gap-1.5 pt-1 pb-2 md:flex"
      >
        {buttons}
        <div className="mt-auto flex flex-col items-center">
          <NavStyleContext value="rail">{user}</NavStyleContext>
        </div>
      </nav>
      {editing || !collapsed ? (
        <aside data-sidebar="" data-shell-nav="" className={SIDEBAR_COLUMN}>
          {sidebar}
        </aside>
      ) : null}
    </>
  );
};

/** The `tabs` frame's shell editor: one for the bar's Customize button and the column it edits in. */
export const ShellEditor = ({ children }: { children: ReactNode }) => {
  const editor = useLayoutEditor(SHELL, parseOptions);

  return <LayoutEditorProvider editor={editor}>{children}</LayoutEditorProvider>;
};

/** Under `ShellEditor`, while editing: the rail, the sidebars and beside, left of the page. */
export const ShellEditorColumn = () => {
  const { mode } = useLayoutEditorContext();

  return mode.kind === "editing" ? (
    <aside data-sidebar="" data-shell-nav="" className={SIDEBAR_COLUMN}>
      <SidebarEditor />
    </aside>
  ) : null;
};

const ShellNavigationLayout = (props: ShellNavigationProps) => {
  const editor = useLayoutEditor(SHELL, parseOptions);

  return (
    <LayoutEditorProvider editor={editor}>
      <ShellNavigationBody {...props} />
    </LayoutEditorProvider>
  );
};

const ShellNavigationSkeleton = ({ variant }: { variant: ShellNavVariant }) =>
  variant === "sheet" ? (
    <SidebarSectionsSkeleton />
  ) : (
    <>
      <div className="hidden w-13 shrink-0 md:block" />
      <aside data-sidebar="" className={SIDEBAR_COLUMN}>
        <SidebarSectionsSkeleton />
      </aside>
    </>
  );

/**
 * Superego's window, left of the page: the rail (its own buttons, then one per sidebar, the account
 * at its foot) and the open sidebar. On a phone, the sheet: the rail's buttons in a row above it.
 */
export const ShellNavigation = (props: ShellNavigationProps) => (
  <Suspense fallback={<ShellNavigationSkeleton variant={props.variant} />}>
    <ShellNavigationLayout {...props} />
  </Suspense>
);
