"use client";

import type { Layout, LayoutTarget, ResolvedSection } from "@repo/contract/layout/layout-schema";
import { Icon } from "@repo/ui/components/icon";
import { Kbd } from "@repo/ui/components/kbd";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { cn } from "cn";
import { SearchIcon } from "lucide-react";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { CustomizeButton } from "#/components/layout/customize-button.tsx";
import {
  LayoutEditorProvider,
  useLayoutEditor,
  useLayoutEditorContext,
} from "#/components/layout/layout-editor.tsx";
import { SectionPanel } from "#/components/layout/layout-place.tsx";
import { panelOptionsParser } from "#/components/layout/panel-options.ts";
import { SHORTCUTS } from "#/lib/shortcuts.ts";

import { SidebarEditor, SidebarSectionsSkeleton } from "./app-sidebar.tsx";
import { useOpenCommandMenu } from "./command-menu.tsx";
import { NavStyleContext } from "./nav-style-context.ts";
import { useSidebar } from "./sidebar-provider.tsx";

const SHELL: LayoutTarget = { surface: "shell" };

const parseOptions = panelOptionsParser([]);

const SHELL_SIDEBAR_COLUMN =
  "hidden w-66 shrink-0 overflow-hidden text-sidebar-foreground transition-[margin-left,opacity] duration-250 ease-standard md:flex data-collapsed:invisible data-collapsed:-ml-66 data-collapsed:opacity-0 motion-reduce:transition-none";

const RAIL_BUTTON =
  "flex size-7 shrink-0 items-center justify-center rounded-md touch:size-10 text-muted-foreground outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-3.5 [&_svg]:shrink-0 aria-[current=true]:bg-fill-strong aria-[current=true]:text-foreground";

const RAIL = "flex w-10 touch:w-12 shrink-0 flex-col items-center bg-fill-hover dark:bg-black/35";

const HEAD_ROW = "flex h-10 shrink-0 items-center";

const shownIn = (layout: Layout, place: "rail" | "sidebar") =>
  layout.places.find((candidate) => candidate.place === place)?.sections.filter((s) => s.shown) ??
  [];

const RailTip = ({
  children,
  hint,
  title,
}: {
  children: ReactNode;
  hint?: string;
  title: string;
}) => (
  <Tooltip>
    <TooltipTrigger render={<div className="flex" />}>{children}</TooltipTrigger>
    <TooltipContent side="right">
      {title}
      {hint === undefined ? null : <Kbd>{hint}</Kbd>}
    </TooltipContent>
  </Tooltip>
);

const SearchButton = () => {
  const openCommandMenu = useOpenCommandMenu();

  return (
    <RailTip title="Search" hint={useHotkeyLabel(SHORTCUTS.commandMenu.defaultHotkey)}>
      <button type="button" aria-label="Search" onClick={openCommandMenu} className={RAIL_BUTTON}>
        <SearchIcon />
      </button>
    </RailTip>
  );
};

const SidebarButton = ({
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
      aria-current={open ? "true" : undefined}
      onClick={onSelect}
      className={RAIL_BUTTON}
    >
      <Icon name={section.icon} />
    </button>
  </RailTip>
);

interface ShellSidebarProps {
  /** The workspace and account menu, at the rail's head. */
  user: ReactNode;
  variant: "sheet" | "window";
}

const Rail = ({ layout, user }: { layout: Layout; user: ReactNode }) => {
  const { marked, open, select, sidebars } = useSidebar();

  return (
    <div className={cn(RAIL, "pb-2")}>
      <div className={cn(HEAD_ROW, "justify-center")}>
        <NavStyleContext value="rail">{user}</NavStyleContext>
      </div>
      <nav aria-label="Rail" className="flex min-h-0 flex-1 flex-col items-center gap-0.75 pt-0.5">
        <NavStyleContext value="rail">
          {shownIn(layout, "rail").map((section) => (
            <RailTip key={section.id} title={section.title}>
              <SectionPanel context={{}} section={section} />
            </RailTip>
          ))}
        </NavStyleContext>
        {sidebars.map((section) => (
          <SidebarButton
            key={section.id}
            section={section}
            open={marked && section.id === open?.id}
            onSelect={() => {
              select(section.id);
            }}
          />
        ))}
      </nav>
      <div className="flex flex-col items-center gap-0.75">
        <CustomizeButton
          label="Customize sidebar"
          iconOnly
          className="size-7 rounded-md text-muted-foreground hover:bg-fill-hover hover:text-foreground [&_svg]:size-3.5"
        />
        <SearchButton />
      </div>
    </div>
  );
};

const OpenSidebar = () => {
  const { mode } = useLayoutEditorContext();
  const { open } = useSidebar();
  const editing = mode.kind === "editing";
  const title = editing ? "Customize sidebar" : (open?.title ?? "");

  const list = open ? (
    <nav
      aria-label={open.title}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5 pt-0.5 pb-2"
    >
      <SectionPanel context={{}} section={open} />
    </nav>
  ) : null;

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className={cn(HEAD_ROW, "px-3")}>
        <h2 className="min-w-0 flex-1 truncate text-title font-[560]">{title}</h2>
      </div>
      {editing ? <SidebarEditor /> : list}
    </div>
  );
};

const ShellSidebarBody = ({ user, variant }: ShellSidebarProps) => {
  const { layout, mode } = useLayoutEditorContext();
  const { collapsed } = useSidebar();

  const body = (
    <>
      <Rail layout={layout} user={user} />
      <OpenSidebar />
    </>
  );

  if (variant === "sheet") {
    return <div className="flex min-h-0 flex-1">{body}</div>;
  }

  const hidden = collapsed && mode.kind !== "editing";

  return (
    <aside
      data-sidebar=""
      data-collapsed={hidden ? "" : undefined}
      inert={hidden}
      className={SHELL_SIDEBAR_COLUMN}
    >
      {body}
    </aside>
  );
};

const ShellSidebarLayout = (props: ShellSidebarProps) => {
  const editor = useLayoutEditor(SHELL, parseOptions);

  return (
    <LayoutEditorProvider editor={editor}>
      <ShellSidebarBody {...props} />
    </LayoutEditorProvider>
  );
};

/** The rail and sidebar's shape while the shell's layout loads. */
export const ShellSidebarSkeleton = ({ variant }: { variant: ShellSidebarProps["variant"] }) => {
  const body = (
    <>
      <div className={RAIL}>
        <div className={HEAD_ROW}>
          <Skeleton className="size-5 rounded-[5px]" />
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className={cn(HEAD_ROW, "pl-3")}>
          <Skeleton className="h-4 w-20" />
        </div>
        <SidebarSectionsSkeleton />
      </div>
    </>
  );

  return variant === "sheet" ? (
    <div className="flex min-h-0 flex-1">{body}</div>
  ) : (
    <aside data-sidebar="" className={SHELL_SIDEBAR_COLUMN}>
      {body}
    </aside>
  );
};

/**
 * The `sidebar` frame, left of the page: a rail of icons (the workspace and account menu at its
 * head, the rail's links, a button per sidebar, Customize and search at its foot) beside the sidebar that button
 * opens, one at a time, its title on the title bar's line. The title bar's toggle hides both. On a
 * phone the same two columns fill the sheet.
 */
export const ShellSidebar = (props: ShellSidebarProps) => (
  <Suspense fallback={<ShellSidebarSkeleton variant={props.variant} />}>
    <ShellSidebarLayout {...props} />
  </Suspense>
);
