"use client";

import { SETTINGS_SECTIONS, settingsHref } from "@repo/contract/workspace/workspace-paths";
import { Icon } from "@repo/ui/components/icon";

import { NavLink } from "@/components/app/nav-link";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";

const TAB_CLASS_NAME =
  "flex h-10 shrink-0 items-center gap-1.5 border-b-2 border-transparent px-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground [&_svg]:size-4 aria-[current=page]:border-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground";

/** The settings sections as tabs. */
export const SettingsNav = () => {
  const workspace = useWorkspaceSlug();

  return (
    <nav aria-label="Settings" className="flex gap-5 overflow-x-auto border-b px-4 md:px-8">
      {SETTINGS_SECTIONS.map((section) => (
        <NavLink
          key={section.section}
          matchPrefix
          href={settingsHref(workspace, section.section)}
          className={TAB_CLASS_NAME}
        >
          <Icon name={section.icon} />
          {section.label}
        </NavLink>
      ))}
    </nav>
  );
};
