"use client";

import type { Layout, LayoutTarget, ResolvedSection } from "@repo/contract/layout/layout-schema";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible";
import { Kbd } from "@repo/ui/components/kbd";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { ChevronDownIcon, SearchIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { Suspense, useState } from "react";
import type { ReactNode } from "react";

import { BesideToggle } from "@/components/beside/beside-toggle";
import { CustomizeButton } from "@/components/layout/customize-button";
import {
  LayoutEditorProvider,
  useLayoutEditor,
  useLayoutEditorContext,
} from "@/components/layout/layout-editor";
import { SectionPanel } from "@/components/layout/layout-place";
import { panelOptionsParser } from "@/components/layout/panel-options";
import { SHORTCUTS } from "@/lib/shortcuts";
import { appRegistry } from "@/plugin-host/registry";

import { SidebarEditor, SidebarSectionsSkeleton } from "./app-sidebar";
import { useOpenCommandMenu } from "./command-menu";
import { useWorkspaceSlug } from "./workspace-provider";

const SHELL: LayoutTarget = { surface: "shell" };

const parseOptions = panelOptionsParser([]);

/** The `sidebar` frame's column: the full height of the window, the page flush beside it. */
export const SHELL_SIDEBAR_COLUMN =
  "hidden w-60 shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:flex";

const shownIn = (layout: Layout, place: "rail" | "sidebar") =>
  layout.places.find((candidate) => candidate.place === place)?.sections.filter((s) => s.shown) ??
  [];

const SearchBox = () => {
  const openCommandMenu = useOpenCommandMenu();
  const hint = useHotkeyLabel(SHORTCUTS.commandMenu.defaultHotkey);

  return (
    <button
      type="button"
      onClick={openCommandMenu}
      className="flex h-7 w-full items-center gap-2 rounded-md border border-input bg-background px-2 text-(length:--ui-text) font-medium text-foreground shadow-xs outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
    >
      <SearchIcon />
      <span className="flex-1 text-left">Search</span>
      <Kbd className="h-5 border border-input bg-background text-[10px]">{hint}</Kbd>
    </button>
  );
};

const SidebarGroup = ({
  onOpenChange,
  open,
  section,
}: {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  section: ResolvedSection;
}) => (
  <Collapsible open={open} onOpenChange={onOpenChange} className="mt-3 flex flex-col">
    <CollapsibleTrigger className="group flex h-6 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
      <ChevronDownIcon className="size-3 -rotate-90 transition-transform group-data-[panel-open]:rotate-0" />
      {section.title}
    </CollapsibleTrigger>
    <CollapsibleContent className="flex flex-col gap-px pt-0.5">
      <SectionPanel context={{}} section={section} />
    </CollapsibleContent>
  </Collapsible>
);

const SidebarGroups = ({ layout }: { layout: Layout }) => {
  const slug = useWorkspaceSlug();
  const pathname = usePathname();
  const [toggled, setToggled] = useState<Record<string, boolean>>({});

  return shownIn(layout, "sidebar").map((section, index) => (
    <SidebarGroup
      key={section.id}
      section={section}
      open={
        toggled[section.id] ??
        (index === 0 || appRegistry.panel(section.id)?.opensAt?.({ pathname, slug }) === true)
      }
      onOpenChange={(open) => {
        setToggled((current) => ({ ...current, [section.id]: open }));
      }}
    />
  ));
};

type ShellSidebarVariant = "sheet" | "window";

interface ShellSidebarProps {
  /** The workspace and account menu, at the sidebar's head. */
  user: ReactNode;
  variant: ShellSidebarVariant;
}

const ShellSidebarBody = ({ user, variant }: ShellSidebarProps) => {
  const { layout, mode } = useLayoutEditorContext();

  const body = (
    <>
      <div className="flex h-13 shrink-0 items-center gap-1 border-b border-sidebar-border px-2">
        <div className="min-w-0 flex-1">{user}</div>
        {variant === "window" ? <BesideToggle /> : null}
      </div>
      {mode.kind === "editing" ? (
        <SidebarEditor />
      ) : (
        <>
          <div className="p-2">
            <SearchBox />
          </div>
          <nav
            aria-label="Sections"
            className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2 pb-2"
          >
            {shownIn(layout, "rail").map((section) => (
              <SectionPanel key={section.id} context={{}} section={section} />
            ))}
            <SidebarGroups layout={layout} />
          </nav>
          <div className="hidden border-t border-sidebar-border p-2 md:block md:empty:hidden">
            <CustomizeButton label="Customize sidebar" />
          </div>
        </>
      )}
    </>
  );

  return variant === "sheet" ? (
    body
  ) : (
    <aside data-sidebar="" data-shell-nav="" className={SHELL_SIDEBAR_COLUMN}>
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

const ShellSidebarSkeleton = ({ variant }: { variant: ShellSidebarVariant }) =>
  variant === "sheet" ? (
    <SidebarSectionsSkeleton />
  ) : (
    <aside data-sidebar="" className={SHELL_SIDEBAR_COLUMN}>
      <div className="h-13 shrink-0 border-b border-sidebar-border" />
      <SidebarSectionsSkeleton />
    </aside>
  );

/**
 * The `sidebar` frame, left of the page: the workspace menu, search, the rail's links, then each
 * sidebar as a group that folds (the first, and the one this page belongs to, start open), and
 * Customize at its foot. On a phone the same column fills the sheet.
 */
export const ShellSidebar = (props: ShellSidebarProps) => (
  <Suspense fallback={<ShellSidebarSkeleton variant={props.variant} />}>
    <ShellSidebarLayout {...props} />
  </Suspense>
);
