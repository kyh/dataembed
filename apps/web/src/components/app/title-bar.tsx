"use client";

import { workspacePath } from "@repo/contract/workspace/workspace-paths";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { cn } from "cn";
import { ArrowLeftIcon, ArrowRightIcon, PanelLeftIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { BesideToggle } from "#/components/beside/beside-toggle.tsx";

import type { OpenTab } from "./open-tabs.ts";
import { closeTab, useOpenTabs } from "./open-tabs.ts";
import { useSidebar } from "./sidebar-provider.tsx";
import { useWorkspaceSlug } from "./workspace-slug.ts";

const ICON_BUTTON =
  "flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-4";

const HeaderButton = ({
  children,
  label,
  onClick,
  pressed,
}: {
  children: ReactNode;
  label: string;
  onClick: () => void;
  pressed?: boolean;
}) => (
  <Tooltip>
    <TooltipTrigger
      render={
        <button
          type="button"
          aria-label={label}
          aria-pressed={pressed}
          onClick={onClick}
          className={ICON_BUTTON}
        />
      }
    >
      {children}
    </TooltipTrigger>
    <TooltipContent side="bottom">{label}</TooltipContent>
  </Tooltip>
);

const TitleBarTab = ({
  active,
  onClose,
  tab,
}: {
  active: boolean;
  onClose: () => void;
  tab: OpenTab;
}) => (
  <div
    className={cn(
      "group flex h-7 w-39 shrink-0 items-center rounded-md pr-1 text-xs",
      active
        ? "bg-shell-tab-selected text-foreground ring-1 ring-input"
        : "text-muted-foreground hover:bg-fill-hover hover:text-foreground",
    )}
  >
    <Link
      href={tab.href}
      aria-current={active ? "page" : undefined}
      title={tab.title}
      className="flex h-full min-w-0 flex-1 items-center rounded-md pr-1 pl-2.5 outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      <span className="truncate">{tab.title}</span>
    </Link>
    <button
      type="button"
      aria-label={`Close ${tab.title}`}
      onClick={onClose}
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:bg-fill-hover hover:text-foreground focus-visible:opacity-100 [&_svg]:size-3",
        active ? "opacity-100" : "opacity-0 group-hover:opacity-100",
      )}
    >
      <XIcon />
    </button>
  </div>
);

const pathOf = (tab: OpenTab) => tab.href.split("?")[0];

const TitleBarTabs = () => {
  const workspace = useWorkspaceSlug();
  const pathname = usePathname();
  const router = useRouter();
  const tabs = useOpenTabs(workspace);

  const close = (tab: OpenTab) => {
    const next = closeTab(workspace, tab.id);

    if (pathOf(tab) === pathname) {
      router.push(next?.href ?? workspacePath(workspace));
    }
  };

  return (
    <nav
      aria-label="Open pages"
      className="flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto pl-1.5 [scrollbar-width:none]"
    >
      {tabs.map((tab) => (
        <TitleBarTab
          key={tab.id}
          tab={tab}
          active={pathOf(tab) === pathname}
          onClose={() => {
            close(tab);
          }}
        />
      ))}
    </nav>
  );
};

/**
 * The window's top row, as Paradev's: history and the sidebar's toggle over the rail and sidebar,
 * then the open pages' tabs above the page's card, and what's beside the page at the end.
 */
export const TitleBar = () => {
  const router = useRouter();
  const { collapsed, toggle } = useSidebar();

  return (
    <div className="hidden h-11 shrink-0 items-stretch pr-2.5 md:flex">
      <div
        className={cn(
          "flex shrink-0 items-center gap-0.5 pl-3",
          !collapsed && "w-[calc(52px+15rem)]",
        )}
      >
        <HeaderButton
          label="Back"
          onClick={() => {
            router.back();
          }}
        >
          <ArrowLeftIcon strokeWidth={1.75} />
        </HeaderButton>
        <HeaderButton
          label="Forward"
          onClick={() => {
            router.forward();
          }}
        >
          <ArrowRightIcon strokeWidth={1.75} />
        </HeaderButton>
        <HeaderButton
          label={collapsed ? "Show sidebar" : "Hide sidebar"}
          pressed={!collapsed}
          onClick={toggle}
        >
          <PanelLeftIcon strokeWidth={1.75} />
        </HeaderButton>
      </div>
      <TitleBarTabs />
      <div className="flex shrink-0 items-center pl-2">
        <BesideToggle />
      </div>
    </div>
  );
};
