"use client";

import { SettingsIcon } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@repo/ui/components/badge";

import { roleReaches } from "@repo/contract/access";
import { settingsRootHref } from "@repo/contract/workspace/workspace-paths";
import { NavLink, useHost, useWorkspaceRole } from "@repo/plugin-sdk/app";

const APPROVALS_POLL_MS = 30_000;

const WaitingApprovals = () => {
  const { orpc, slug } = useHost();

  const waiting = useQuery({
    ...orpc.approvals.list.queryOptions({ input: { status: "pending", workspace: slug } }),
    refetchInterval: APPROVALS_POLL_MS,
    select: ({ approvals }) => approvals.length,
  }).data;

  return waiting ? (
    <Badge className="ml-auto h-4 px-1.5 tabular-nums">
      {waiting}
      <span className="sr-only"> waiting for approval</span>
    </Badge>
  ) : null;
};

/** One link: the settings pages' own tabs lead to each section. */
export const SettingsLink = () => {
  const { slug } = useHost();
  const mayApprove = roleReaches(useWorkspaceRole(), "admin");

  return (
    <NavLink href={settingsRootHref(slug)} matchPrefix>
      <SettingsIcon />
      Settings
      {mayApprove ? <WaitingApprovals /> : null}
    </NavLink>
  );
};
