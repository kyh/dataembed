"use client";

import { roleReaches } from "@repo/contract/access";
import { SETTINGS_SECTIONS, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useWorkspaceRole } from "@repo/plugin-sdk/app";
import { Badge } from "@repo/ui/components/badge";
import { Icon } from "@repo/ui/components/icon";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";

import { NavLink } from "#/components/app/nav-link.tsx";
import { useSidebar } from "#/components/app/sidebar-provider.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

const TAB_CLASS_NAME =
  "flex h-6.5 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium text-subtle-foreground outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 touch:h-9 [&_svg]:size-3.5 aria-[current=page]:bg-fill-selected aria-[current=page]:text-foreground";

const APPROVALS_POLL_MS = 30_000;

const WaitingApprovals = () => {
  const workspace = useWorkspaceSlug();
  const mayApprove = roleReaches(useWorkspaceRole(), "admin");

  const waiting = useQuery({
    ...orpc.approvals.pendingCount.queryOptions({ input: { workspace } }),
    enabled: mayApprove,
    refetchInterval: APPROVALS_POLL_MS,
    select: ({ count }) => count,
  }).data;

  return mayApprove && waiting !== undefined && waiting !== 0 ? (
    <Badge className="h-4 px-1.5 tabular-nums">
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
