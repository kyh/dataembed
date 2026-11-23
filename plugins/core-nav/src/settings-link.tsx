"use client";

import { roleReaches } from "@repo/contract/access";
import { settingsHref, settingsRootHref } from "@repo/contract/workspace/workspace-paths";
import { NavLink, useHost, useWorkspaceRole } from "@repo/plugin-sdk/app";
import { Badge } from "@repo/ui/components/badge";
import { useQuery } from "@tanstack/react-query";
import { SettingsIcon } from "lucide-react";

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

/** One link: the settings pages' own tabs lead to each section, and a waiting approval to AI & agents. */
export const SettingsLink = () => {
  const { slug } = useHost();
  const mayApprove = roleReaches(useWorkspaceRole(), "admin");
  const waiting = useWaitingApprovals(mayApprove);
  const root = settingsRootHref(slug);

  return (
    <NavLink href={waiting > 0 ? settingsHref(slug, "ai") : root} matchPrefix={root}>
      <SettingsIcon />
      Settings
      {waiting > 0 ? (
        <Badge className="ml-auto h-4 px-1.5 tabular-nums">
          {waiting}
          <span className="sr-only"> waiting for approval</span>
        </Badge>
      ) : null}
    </NavLink>
  );
};
