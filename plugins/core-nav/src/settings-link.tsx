"use client";

import { SETTINGS_SECTIONS, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { NavLink, useHost, useWaitingApprovals } from "@repo/plugin-sdk/app";
import { Badge } from "@repo/ui/components/badge";
import { Icon } from "@repo/ui/components/icon";

import { SectionLabel } from "./section-label.tsx";

const GROUPS = [
  { id: "workspace", label: "Workspace" },
  { id: "you", label: "You" },
] as const;

/** The Settings sidebar: the workspace's pages, then yours; AI & agents counts the approvals waiting. */
export const SettingsLink = () => {
  const { slug } = useHost();
  const waiting = useWaitingApprovals();

  return (
    <div className="flex flex-col">
      {GROUPS.map((group) => (
        <section key={group.id} aria-label={group.label} className="flex flex-col not-first:mt-2.5">
          <SectionLabel>{group.label}</SectionLabel>
          {SETTINGS_SECTIONS.filter((section) => section.group === group.id).map((section) => (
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
        </section>
      ))}
    </div>
  );
};
