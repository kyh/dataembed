import { CircleCheckIcon, PowerOffIcon, TriangleAlertIcon } from "lucide-react";
import { Badge } from "@repo/ui/components/badge";

import type { PluginInfo } from "@repo/contract/plugin/plugin-schema";

const CATEGORY_LABELS = new Map([
  ["agents", "Agents"],
  ["ai", "AI"],
  ["data", "Data"],
  ["integrations", "Integrations"],
  ["productivity", "Productivity"],
]);

export const categoryLabel = (category: string) => CATEGORY_LABELS.get(category) ?? category;

/**
 * Off, or — once turned on — ready or still needing configuration. `enabled` is the state the page
 * shows (the requested one while a change saves), not necessarily `plugin.enabled` yet.
 */
export const PluginStatusBadge = ({
  enabled,
  plugin,
}: {
  enabled: boolean;
  plugin: PluginInfo;
}) => {
  if (!enabled) {
    return (
      <Badge variant="secondary" className="text-muted-foreground">
        <PowerOffIcon data-icon="inline-start" />
        Off
      </Badge>
    );
  }
  return plugin.status === "ready" ? (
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
