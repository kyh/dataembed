"use client";

import { useQuery } from "@tanstack/react-query";
import { Badge } from "@repo/ui/components/badge";
import { Icon } from "@repo/ui/components/icon";

import { roleReaches } from "@repo/contract/access";
import { SETTINGS_SECTIONS, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { NavLink, useHost, useWorkspaceRole } from "@repo/plugin-sdk/app";

import { SectionLabel } from "./section-label";

/** Nothing pushes a new approval, so this asks while the page shows (never in a hidden tab). */
const APPROVALS_POLL_MS = 30_000;

/** How many changes agents asked for wait for an owner or admin to decide them. */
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

export const SettingsSection = () => {
  const { slug } = useHost();
  const mayApprove = roleReaches(useWorkspaceRole(), "admin");
  return (
    <div className="flex flex-col gap-px">
      <SectionLabel>Settings</SectionLabel>
      {SETTINGS_SECTIONS.map((section) => (
        <NavLink key={section.section} href={settingsHref(slug, section.section)} matchPrefix>
          <Icon name={section.icon} />
          {section.label}
          {section.section === "ai" && mayApprove ? <WaitingApprovals /> : null}
        </NavLink>
      ))}
    </div>
  );
};
