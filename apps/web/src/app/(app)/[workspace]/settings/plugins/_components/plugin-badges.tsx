import type { ActionTargetKind } from "@repo/contract/action/action-schema";
import type { PluginCategory } from "@repo/contract/plugin/plugin-schema";
import type { WorkspacePluginVersion } from "@repo/contract/plugin/workspace-plugin-schema";
import { Badge } from "@repo/ui/components/badge";
import { Spinner } from "@repo/ui/components/spinner";
import type { LucideIcon } from "lucide-react";
import {
  BlocksIcon,
  CircleCheckIcon,
  PowerOffIcon,
  TriangleAlertIcon,
  UserIcon,
  UserPenIcon,
  UsersIcon,
} from "lucide-react";

import type { ShownStatus } from "./plugin-mutations.ts";

export const CATEGORY_LABELS = {
  agents: "Agents",
  ai: "AI",
  data: "Data",
  views: "Views",
} as const satisfies Record<PluginCategory, string>;

/** Where an action of each target kind is offered. */
export const ACTION_TARGET_LABELS = {
  field: "Field menu",
  object: "Object toolbar",
  records: "Selected records",
  workspace: "Workspace",
} as const satisfies Record<ActionTargetKind, string>;

/** Off, ready, on but still needing configuration, or on its way while a change saves. */
export const PluginStateBadge = ({ shown }: { shown: ShownStatus }) => {
  switch (shown.state) {
    case "switching": {
      return (
        <Badge variant="outline" className="text-muted-foreground">
          <Spinner data-icon="inline-start" />
          {shown.to === "on" ? "Turning on…" : "Turning off…"}
        </Badge>
      );
    }

    case "disabled": {
      return (
        <Badge variant="secondary" className="text-muted-foreground">
          <PowerOffIcon data-icon="inline-start" />
          Off
        </Badge>
      );
    }

    case "enabled": {
      return (
        <Badge variant="outline" className="text-emerald-600 dark:text-emerald-400">
          <CircleCheckIcon data-icon="inline-start" />
          Ready
        </Badge>
      );
    }

    case "needs_configuration": {
      return (
        <Badge variant="outline" className="text-amber-600 dark:text-amber-400">
          <TriangleAlertIcon data-icon="inline-start" />
          Needs configuration
        </Badge>
      );
    }

    default: {
      return shown satisfies never;
    }
  }
};

/** A core plugin: part of the app, always on. */
export const CoreBadge = () => (
  <Badge variant="secondary">
    <BlocksIcon data-icon="inline-start" />
    Core
  </Badge>
);

const VERSION_BADGES = {
  everyone: { icon: UsersIcon, label: "Everyone" },
  mine: { icon: UserIcon, label: "Just me" },
  mine_over_everyone: { icon: UserPenIcon, label: "Changed for me" },
} as const satisfies Record<WorkspacePluginVersion, { icon: LucideIcon; label: string }>;

export const workspacePluginVersionLabel = (version: WorkspacePluginVersion) =>
  VERSION_BADGES[version].label;

export const WorkspacePluginVersionBadge = ({ version }: { version: WorkspacePluginVersion }) => {
  const { icon: VersionIcon, label } = VERSION_BADGES[version];

  return (
    <Badge variant="secondary">
      <VersionIcon data-icon="inline-start" />
      {label}
    </Badge>
  );
};

/** Why a plugin that's on isn't ready; nothing when it's ready, off or switching. */
export const PluginStateNote = ({ shown }: { shown: ShownStatus }) =>
  shown.state === "needs_configuration" ? (
    <p className="text-xs text-amber-700 dark:text-amber-400">{shown.reason}</p>
  ) : null;
