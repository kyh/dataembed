"use client";

import type { ResolvedSection } from "@repo/contract/layout/layout-schema";
import { Icon } from "@repo/ui/components/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { SearchIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { Suspense, useState } from "react";
import type { ReactNode } from "react";

import { CustomizeButton } from "#/components/layout/customize-button.tsx";
import { useLayoutEditorContext } from "#/components/layout/layout-editor.tsx";
import { SectionPanel, shownSections } from "#/components/layout/layout-place.tsx";
import { appRegistry } from "#/plugin-host/registry.ts";

import { useOpenCommandMenu } from "./command-menu.tsx";
import { NavStyleContext } from "./nav-style-context.ts";
import { SidebarNavigateContext } from "./sidebar-navigate-context.ts";
import { useWorkspaceSlug } from "./workspace-slug.ts";

const TAB =
  "flex h-8 items-center gap-1.5 rounded-md px-2.5 text-(length:--ui-text) text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0 aria-expanded:bg-card aria-expanded:text-foreground aria-[current=page]:bg-card aria-[current=page]:text-foreground aria-[current=page]:shadow-xs";

const ActiveSidebarTab = ({ section }: { section: ResolvedSection }) => {
  const slug = useWorkspaceSlug();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const here = appRegistry.panel(section.id)?.opensAt?.({ pathname, slug }) === true;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={TAB} aria-current={here ? "page" : undefined}>
        <Icon name={section.icon} />
        {section.title}
      </PopoverTrigger>
      <PopoverContent align="center" className="max-h-[70dvh] w-64 gap-0 overflow-y-auto p-1.5">
        <SidebarNavigateContext
          value={() => {
            setOpen(false);
          }}
        >
          <nav aria-label={section.title} className="flex flex-col gap-px">
            <SectionPanel context={{}} section={section} />
          </nav>
        </SidebarNavigateContext>
      </PopoverContent>
    </Popover>
  );
};

const SidebarTab = ({ section }: { section: ResolvedSection }) => (
  <Suspense
    fallback={
      <span className={TAB}>
        <Icon name={section.icon} />
        {section.title}
      </span>
    }
  >
    <ActiveSidebarTab section={section} />
  </Suspense>
);

const SearchButton = () => {
  const openCommandMenu = useOpenCommandMenu();

  return (
    <button type="button" aria-label="Search" onClick={openCommandMenu} className={TAB}>
      <SearchIcon />
    </button>
  );
};

/**
 * The `tabs` frame's bar: the workspace's name, then the rail's links and the sidebars as one row of
 * tabs centered across the top, then Customize, search, what's beside the page and the account.
 * It renders under the shell's editor, whose column edits the sections while Customize is on.
 */
export const ShellTabs = ({ end, name }: { end: ReactNode; name: ReactNode }) => {
  const { layout } = useLayoutEditorContext();

  return (
    <header className="hidden h-14 shrink-0 items-center gap-3 border-b bg-card px-5 md:flex">
      <span className="min-w-0 flex-1 truncate font-heading text-lg">{name}</span>
      <nav
        aria-label="Sections"
        className="flex shrink-0 items-center gap-0.5 rounded-[calc(var(--radius)+3px)] bg-muted p-[3px]"
      >
        <NavStyleContext value="tab">
          {shownSections(layout, "rail").map((section) => (
            <SectionPanel key={section.id} context={{}} section={section} />
          ))}
        </NavStyleContext>
        {shownSections(layout, "sidebar").map((section) => (
          <SidebarTab key={section.id} section={section} />
        ))}
      </nav>
      <div className="flex flex-1 items-center justify-end gap-1">
        <CustomizeButton label="Customize tabs" />
        <SearchButton />
        <NavStyleContext value="tab">{end}</NavStyleContext>
      </div>
    </header>
  );
};
