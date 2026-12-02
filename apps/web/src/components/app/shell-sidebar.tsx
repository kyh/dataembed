"use client";

import type { Layout, LayoutTarget, ResolvedSection } from "@repo/contract/layout/layout-schema";
import { workspacePath } from "@repo/contract/workspace/workspace-paths";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible";
import { Icon } from "@repo/ui/components/icon";
import { Kbd } from "@repo/ui/components/kbd";
import { Logo } from "@repo/ui/components/logo";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { cn } from "cn";
import { ChevronDownIcon, ChevronRightIcon, SearchIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, use, useState } from "react";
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
import { siteConfig } from "#/lib/site-config.ts";
import { appRegistry } from "#/plugin-host/registry.ts";

import { SidebarEditor, SidebarSectionsSkeleton } from "./app-sidebar.tsx";
import { useOpenCommandMenu } from "./command-menu.tsx";
import { navLinkClassName } from "./nav-link.tsx";
import { SidebarNavigateContext } from "./sidebar-navigate-context.ts";
import { useSidebar } from "./sidebar-provider.tsx";
import { useWorkspaceSlug } from "./workspace-slug.ts";

const SHELL: LayoutTarget = { surface: "shell" };

const parseOptions = panelOptionsParser([]);

/**
 * The `sidebar` frame's column, as Yoji's: on the window itself, its own height, no edge of its
 * own. Hidden, it slides out to the left and the page's card takes its width.
 */
export const SHELL_SIDEBAR_COLUMN =
  "hidden w-59 shrink-0 flex-col overflow-hidden px-2.5 pb-2.5 text-sidebar-foreground transition-[margin-left,opacity] duration-250 ease-standard md:flex data-collapsed:invisible data-collapsed:-ml-59 data-collapsed:opacity-0 motion-reduce:transition-none";

const HEAD_BUTTON =
  "flex size-7 shrink-0 items-center justify-center rounded-md text-subtle-foreground outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-4";

const shownIn = (layout: Layout, place: "rail" | "sidebar") =>
  layout.places.find((candidate) => candidate.place === place)?.sections.filter((s) => s.shown) ??
  [];

const SearchButton = () => {
  const openCommandMenu = useOpenCommandMenu();
  const hint = useHotkeyLabel(SHORTCUTS.commandMenu.defaultHotkey);

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label="Search"
            onClick={openCommandMenu}
            className={HEAD_BUTTON}
          />
        }
      >
        <SearchIcon />
      </TooltipTrigger>
      <TooltipContent side="bottom">
        Search
        <Kbd>{hint}</Kbd>
      </TooltipContent>
    </Tooltip>
  );
};

const SidebarHead = () => {
  const slug = useWorkspaceSlug();
  const onNavigate = use(SidebarNavigateContext);

  return (
    <div className="flex h-10.5 shrink-0 items-center gap-1 pr-0.5 pl-2">
      <Link
        href={workspacePath(slug)}
        onNavigate={onNavigate}
        className="flex min-w-0 items-center gap-2.25 rounded-md text-title font-[560] outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <Logo aria-hidden="true" className="size-4.5 shrink-0" />
        <span className="truncate">{siteConfig.name}</span>
      </Link>
      <span className="flex-1" />
      <SearchButton />
      <CustomizeButton label="Customize sidebar" iconOnly />
    </div>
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
  <Collapsible
    open={open}
    onOpenChange={onOpenChange}
    data-group={open ? "open" : "folded"}
    className="flex flex-col gap-px [[data-group=open]+&]:mt-3.5"
  >
    {open ? (
      <CollapsibleTrigger className="group flex h-6.5 items-center gap-1 rounded-md px-2 text-xs font-medium text-subtle-foreground mt-3.5 outline-none hover:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
        {section.title}
        <ChevronDownIcon className="size-3 opacity-0 transition-opacity duration-150 ease-standard group-hover:opacity-100 group-focus-visible:opacity-100" />
      </CollapsibleTrigger>
    ) : (
      <CollapsibleTrigger className={cn(navLinkClassName, "group w-full")}>
        <Icon name={section.icon} />
        {section.title}
        <ChevronRightIcon className="ml-auto size-3! opacity-0 transition-opacity duration-150 ease-standard group-hover:opacity-100 group-focus-visible:opacity-100" />
      </CollapsibleTrigger>
    )}
    <CollapsibleContent className="flex flex-col gap-px">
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
  const { collapsed } = useSidebar();
  const editing = mode.kind === "editing";

  const body = (
    <>
      <SidebarHead />
      {editing ? (
        <SidebarEditor />
      ) : (
        <nav
          aria-label="Sections"
          className="-mx-2.5 flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2.5 pt-2.5 pb-2"
        >
          {shownIn(layout, "rail").map((section) => (
            <SectionPanel key={section.id} context={{}} section={section} />
          ))}
          <SidebarGroups layout={layout} />
        </nav>
      )}
      <div className="shrink-0 pt-2">{user}</div>
    </>
  );

  if (variant === "sheet") {
    return <div className="flex min-h-0 flex-1 flex-col px-2.5 pb-2.5">{body}</div>;
  }

  const hidden = collapsed && !editing;

  return (
    <aside
      data-sidebar=""
      data-shell-nav=""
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

const ShellSidebarSkeleton = ({ variant }: { variant: ShellSidebarVariant }) =>
  variant === "sheet" ? (
    <SidebarSectionsSkeleton />
  ) : (
    <aside data-sidebar="" className={SHELL_SIDEBAR_COLUMN}>
      <div className="h-10.5 shrink-0" />
      <SidebarSectionsSkeleton />
    </aside>
  );

/**
 * The `sidebar` frame, left of the page, laid out as Yoji's: the product's name with search and
 * Customize, the rail's links, then each sidebar as a group that folds (the first, and the one this
 * page belongs to, start open; a folded one is a row with its icon), and the workspace and account menu at its foot. On a phone the same
 * column fills the sheet.
 */
export const ShellSidebar = (props: ShellSidebarProps) => (
  <Suspense fallback={<ShellSidebarSkeleton variant={props.variant} />}>
    <ShellSidebarLayout {...props} />
  </Suspense>
);
