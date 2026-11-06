"use client";

import { Icon } from "@repo/ui/components/icon";

import { SETTINGS_SECTIONS, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { NavLink, useHost } from "@repo/plugin-sdk/app";

import { SectionLabel } from "./section-label";

/** The workspace's settings pages, as the settings tabs list them. */
export const SettingsSection = () => {
  const { slug } = useHost();
  return (
    <div className="flex flex-col gap-px">
      <SectionLabel>Settings</SectionLabel>
      {SETTINGS_SECTIONS.map((section) => (
        <NavLink key={section.section} href={settingsHref(slug, section.section)} matchPrefix>
          <Icon name={section.icon} />
          {section.label}
        </NavLink>
      ))}
    </div>
  );
};
