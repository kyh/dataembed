import { CircleCheckIcon, TriangleAlertIcon } from "lucide-react";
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

/** Ready, or what the plugin still needs (readiness is independent of being turned on). */
export const PluginStatusBadge = ({ plugin }: { plugin: PluginInfo }) =>
  plugin.status === "ready" ? (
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
