import {
  BlocksIcon,
  CircleCheckIcon,
  PowerOffIcon,
  TriangleAlertIcon,
  UnplugIcon,
} from "lucide-react";
import { Badge } from "@repo/ui/components/badge";

import { aiSetupMessageFor } from "@repo/contract/ai/ai-setup-copy";
import type { PluginCategory, PluginState } from "@repo/contract/plugin/plugin-schema";
import { isNotReady } from "@repo/contract/plugin/plugin-schema";

export const CATEGORY_LABELS = {
  agents: "Agents",
  ai: "AI",
  data: "Data",
  views: "Views",
} as const satisfies Record<PluginCategory, string>;

/**
 * Off, ready, on but still needing configuration, or on with nothing to configure but not working
 * now. `state` is what the page shows: the requested on/off while a change saves
 * (`usePluginToggle`), not necessarily the stored one yet.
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
  if (state === "unavailable") {
    return (
      <Badge variant="outline" className="text-amber-600 dark:text-amber-400">
        <UnplugIcon data-icon="inline-start" />
        Unavailable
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

/** Why a plugin that's on isn't ready, in words for this viewer; nothing when it's ready or off. */
export const PluginStateNote = ({
  mayChangeAi,
  message,
  state,
}: {
  mayChangeAi: boolean;
  message: string | null;
  state: PluginState;
}) =>
  isNotReady(state) && message ? (
    <p className="text-xs text-amber-700 dark:text-amber-400">
      {aiSetupMessageFor(message, mayChangeAi)}
    </p>
  ) : null;
