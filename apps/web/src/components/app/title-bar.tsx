"use client";

import { workspacePath } from "@repo/contract/workspace/workspace-paths";
import { Icon } from "@repo/ui/components/icon";
import { Kbd } from "@repo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { useHotkey } from "@tanstack/react-hotkeys";
import { cn } from "cn";
import { ChevronLeftIcon, ChevronRightIcon, PanelLeftIcon, PlusIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { BesideToggle } from "#/components/beside/beside-toggle.tsx";
import { SHORTCUTS } from "#/lib/shortcuts.ts";

import { useOpenCommandMenu } from "./command-menu.tsx";
import type { OpenTab } from "./open-tabs.ts";
import { activeTabOf, closeTab, useOpenTabs } from "./open-tabs.ts";
import { useSidebar } from "./sidebar-provider.tsx";
import { useWorkspaceSlug } from "./workspace-slug.ts";

const NAV_BUTTON =
  "flex size-6 shrink-0 items-center justify-center rounded-(--control-radius) text-muted-foreground transition-[background-color,color,scale] duration-140 ease-enter outline-none hover:bg-fill-hover hover:text-foreground active:scale-94 focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-3.5";

const END_BUTTON =
  "flex size-7 shrink-0 items-center justify-center rounded-(--control-radius) text-muted-foreground transition-[background-color,color,scale] duration-140 ease-enter outline-none hover:bg-fill-hover hover:text-foreground active:scale-94 focus-visible:ring-2 focus-visible:ring-ring/50 [&_svg]:size-3.75";

const StripButton = ({
  children,
  className,
  disabled,
  hint,
  label,
  onClick,
  pressed,
}: {
  children: ReactNode;
  className: string;
  disabled?: boolean;
  hint?: string;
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
          disabled={disabled}
          onClick={onClick}
          className={className}
        />
      }
    >
      {children}
    </TooltipTrigger>
    <TooltipContent side="bottom">
      {label}
      {hint === undefined ? null : <Kbd>{hint}</Kbd>}
    </TooltipContent>
  </Tooltip>
);

const StripTab = ({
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
      "group flex h-7 w-40 min-w-26 shrink items-center rounded-(--control-radius) pr-1 transition-colors duration-90",
      active
        ? "bg-background text-foreground shadow-(--edge)"
        : "text-muted-foreground hover:bg-fill-hover hover:text-foreground",
    )}
  >
    <Link
      href={tab.href}
      aria-current={active ? "page" : undefined}
      title={tab.title}
      className="flex h-full min-w-0 flex-1 items-center gap-1.75 rounded-(--control-radius) pr-1 pl-2.25 text-(length:--ui-text) font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      {tab.icon === undefined ? null : (
        <Icon
          name={tab.icon}
          className={cn(
            "size-3.5 shrink-0",
            active ? "text-muted-foreground" : "text-subtle-foreground",
          )}
        />
      )}
      <span className="truncate">{tab.title}</span>
    </Link>
    <button
      type="button"
      aria-label={`Close ${tab.title}`}
      onClick={onClose}
      className={cn(
        "flex h-5 shrink-0 items-center justify-center overflow-hidden rounded-sm text-muted-foreground outline-none hover:bg-fill-strong hover:text-foreground focus-visible:w-5 focus-visible:opacity-100 [&_svg]:size-3",
        active ? "w-5 opacity-100" : "w-0 opacity-0 group-hover:w-5 group-hover:opacity-100",
      )}
    >
      <XIcon />
    </button>
  </div>
);

const StripTabs = () => {
  const workspace = useWorkspaceSlug();
  const pathname = usePathname();
  const router = useRouter();
  const tabs = useOpenTabs(workspace);
  const openCommandMenu = useOpenCommandMenu();
  const active = activeTabOf(tabs, pathname);

  const close = (tab: OpenTab) => {
    const next = closeTab(workspace, tab.id);

    if (tab.id === active?.id) {
      router.push(next?.href ?? workspacePath(workspace));
    }
  };

  return (
    <>
      <nav
        aria-label="Open pages"
        className="flex h-full min-w-0 shrink items-center gap-0.5 overflow-x-auto px-px [scrollbar-width:none]"
      >
        {tabs.map((tab) => (
          <StripTab
            key={tab.id}
            tab={tab}
            active={tab.id === active?.id}
            onClose={() => {
              close(tab);
            }}
          />
        ))}
      </nav>
      <StripButton label="Open a page" className={END_BUTTON} onClick={openCommandMenu}>
        <PlusIcon />
      </StripButton>
    </>
  );
};

/**
 * The window's top row over the page, as Yoji's tab strip: the sidebar's toggle and history, the
 * open pages' tabs with a button that opens another, and what's beside the page at the end. It
 * shares its line with the rail's head and the open sidebar's title.
 */
export const TitleBar = () => {
  const router = useRouter();
  const { display, toggle } = useSidebar();
  const shown = display !== "hidden";
  const hint = useHotkeyLabel(SHORTCUTS.sidebar.defaultHotkey);
  useHotkey(SHORTCUTS.sidebar, toggle);

  return (
    <div className="hidden h-10 shrink-0 items-center gap-0.5 px-2 md:flex">
      <div className="mr-1.5 flex shrink-0 items-center gap-px">
        <StripButton
          label={shown ? "Hide sidebar" : "Show sidebar"}
          hint={hint}
          pressed={shown}
          disabled={display === "editor"}
          className={cn(NAV_BUTTON, "mr-1")}
          onClick={toggle}
        >
          <PanelLeftIcon />
        </StripButton>
        <StripButton
          label="Back"
          className={NAV_BUTTON}
          onClick={() => {
            router.back();
          }}
        >
          <ChevronLeftIcon />
        </StripButton>
        <StripButton
          label="Forward"
          className={NAV_BUTTON}
          onClick={() => {
            router.forward();
          }}
        >
          <ChevronRightIcon />
        </StripButton>
      </div>
      <StripTabs />
      <div className="min-w-2 flex-1" />
      <BesideToggle />
    </div>
  );
};
