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
import { Badge } from "@repo/ui/components/badge";

import type { PluginCategory, PluginState } from "@repo/contract/plugin/plugin-schema";
import type { WorkspacePluginVersion } from "@repo/contract/plugin/workspace-plugin-schema";

export const CATEGORY_LABELS = {
  agents: "Agents",
  ai: "AI",
  data: "Data",
  views: "Views",
} as const satisfies Record<PluginCategory, string>;

/**
 * Off, ready, or on but still needing configuration. `state` is what the page shows: the requested
 * on/off while a change saves (`usePluginToggle`), not necessarily the stored one yet.
 */
export const PluginStateBadge = ({ state }: { state: PluginState }) => {
  if (state === "disabled") {
    return (
      <Badge variant="secondary" className="text-muted-foreground">
        <PowerOffIcon data-icon="inline-start" />
        Off
      </Badge>
    );
  }
  return state === "enabled" ? (
    <Badge variant="outline" className="text-emerald-600 dark:text-emerald-400">
      <CircleCheckIcon data-icon="inline-start" />
      Ready
    </Badge>
  ) : (
    <Badge variant="outline" className="text-amber-600 dark:text-amber-400">
      <TriangleAlertIcon data-icon="inline-start" />
      Needs configuration
    </Badge>
  );
};

/** A core plugin: part of the app, always on. */
export const BuiltInBadge = () => (
  <Badge variant="secondary">
    <BlocksIcon data-icon="inline-start" />
    Built-in
  </Badge>
);

const VERSION_BADGES = {
  everyone: { icon: UsersIcon, label: "Everyone" },
  mine: { icon: UserIcon, label: "Just me" },
  mine_over_everyone: { icon: UserPenIcon, label: "Changed for me" },
} as const satisfies Record<WorkspacePluginVersion, { icon: LucideIcon; label: string }>;

export const WorkspacePluginVersionBadge = ({ version }: { version: WorkspacePluginVersion }) => {
  const { icon: VersionIcon, label } = VERSION_BADGES[version];
  return (
    <Badge variant="secondary">
      <VersionIcon data-icon="inline-start" />
      {label}
    </Badge>
  );
};

/** Why a plugin that's on isn't ready; nothing when it's ready or off. */
export const PluginStateNote = ({
  message,
  state,
}: {
  message: string | null;
  state: PluginState;
}) =>
  state === "needs_configuration" && message ? (
    <p className="text-xs text-amber-700 dark:text-amber-400">{message}</p>
  ) : null;
