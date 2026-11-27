import { manifest as aiFill } from "@repo/plugin-ai-fill/manifest";
import { manifest as copilotInstructions } from "@repo/plugin-copilot-instructions/manifest";
import { manifest as copilot } from "@repo/plugin-copilot/manifest";
import { manifest as coreHome } from "@repo/plugin-core-home/manifest";
import { manifest as coreNav } from "@repo/plugin-core-nav/manifest";
import { manifest as coreRecord } from "@repo/plugin-core-record/manifest";
import { manifest as coreViews } from "@repo/plugin-core-views/manifest";
import { manifest as kanban } from "@repo/plugin-kanban/manifest";
import { manifest as postgresSource } from "@repo/plugin-postgres-source/manifest";
import { manifest as salesSample } from "@repo/plugin-sales-sample/manifest";
import { manifest as themes } from "@repo/plugin-themes/manifest";
import { manifest as webSearch } from "@repo/plugin-web-search/manifest";

/** In display order, core first. */
export const BUNDLED_MANIFESTS = [
  coreViews,
  coreRecord,
  coreHome,
  coreNav,
  themes,
  postgresSource,
  salesSample,
  kanban,
  copilot,
  aiFill,
  webSearch,
  copilotInstructions,
] as const;

type BundledManifest = (typeof BUNDLED_MANIFESTS)[number];

export type BundledId = BundledManifest["id"];

/** Bound in apps/web: the table is the host's own grid and every view type's `Original`. */
export type InAppPluginId = Extract<BundledId, "core-views">;
