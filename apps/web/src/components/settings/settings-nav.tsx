"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import { SETTINGS_SECTIONS, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useWaitingApprovals } from "@repo/plugin-sdk/app";
import { Badge } from "@repo/ui/components/badge";
import { Icon } from "@repo/ui/components/icon";
import { cn } from "cn";

import { NavLink } from "#/components/app/nav-link.tsx";
import { useSidebar } from "#/components/app/sidebar-provider.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";

const TAB_CLASS_NAME =
  "flex h-7 shrink-0 items-center gap-1.5 rounded-(--control-radius) px-2.5 text-(length:--ui-text) font-medium text-muted-foreground outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 touch:h-9 [&_svg]:size-3.5 aria-[current=page]:bg-fill-selected aria-[current=page]:text-foreground";

const WaitingApprovals = () => {
  const waiting = useWaitingApprovals();
  const hydrated = useIsHydrated();

  return hydrated && waiting > 0 ? (
    <Badge size="count">
      {waiting}
      <span className="sr-only"> waiting for approval</span>
    </Badge>
  ) : null;
};

/**
 * The settings sections as tabs, where the Settings sidebar isn't showing them (a phone, or the
 * sidebar hidden); AI & agents counts the approvals waiting for whoever may give them.
 */
export const SettingsNav = () => {
  const workspace = useWorkspaceSlug();
  const { showsThisPage } = useSidebar();

  return (
    <nav
      aria-label="Settings"
      className={cn(
        "flex gap-0.5 overflow-x-auto border-b px-3 py-1.5 md:px-7",
        showsThisPage && "md:hidden",
      )}
    >
      {SETTINGS_SECTIONS.map((section) => (
        <NavLink
          key={section.section}
          matchPrefix
          revealsActive
          href={settingsHref(workspace, section.section)}
          className={TAB_CLASS_NAME}
        >
          <Icon name={section.icon} />
          {section.label}
          {section.section === "ai" ? <WaitingApprovals /> : null}
        </NavLink>
      ))}
    </nav>
  );
};
