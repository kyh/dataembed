"use client";

import { roleReaches } from "@repo/contract/access";
import { SETTINGS_SECTIONS, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { NavLink, useHost, useWorkspaceRole } from "@repo/plugin-sdk/app";
import { Badge } from "@repo/ui/components/badge";
import { Icon } from "@repo/ui/components/icon";
import { useQuery } from "@tanstack/react-query";

const APPROVALS_POLL_MS = 30_000;

const useWaitingApprovals = (enabled: boolean) => {
  const { orpc, slug } = useHost();

  const { data } = useQuery({
    ...orpc.approvals.pendingCount.queryOptions({ input: { workspace: slug } }),
    enabled,
    refetchInterval: APPROVALS_POLL_MS,
    select: ({ count }) => count,
  });

  return enabled ? (data ?? 0) : 0;
};

/** The Settings sidebar: each settings page; AI & agents counts the approvals waiting. */
export const SettingsLink = () => {
  const { slug } = useHost();
  const waiting = useWaitingApprovals(roleReaches(useWorkspaceRole(), "admin"));

  return (
    <div className="flex flex-col gap-px">
      {SETTINGS_SECTIONS.map((section) => (
        <NavLink key={section.section} href={settingsHref(slug, section.section)} matchPrefix>
          <Icon name={section.icon} />
          {section.label}
          {section.section === "ai" && waiting > 0 ? (
            <Badge className="ml-auto h-4 px-1.5 tabular-nums">
              {waiting}
              <span className="sr-only"> waiting for approval</span>
            </Badge>
          ) : null}
        </NavLink>
      ))}
    </div>
  );
};
