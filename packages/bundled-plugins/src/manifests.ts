/**
 * The composition root's one list: every first-party plugin's manifest, compiled in, in display
 * order (core first). Client-safe: manifests are data. The server entries are in `./server`, the
 * app entries in `./app`; each workspace turns the `default` plugins on or off.
 */
import { manifest as aiEnrich } from "@repo/plugin-ai-enrich/manifest";
import { manifest as copilot } from "@repo/plugin-copilot/manifest";
import { manifest as copilotInstructions } from "@repo/plugin-copilot-instructions/manifest";
import { manifest as coreFields } from "@repo/plugin-core-fields/manifest";
import { manifest as coreHome } from "@repo/plugin-core-home/manifest";
import { manifest as coreNav } from "@repo/plugin-core-nav/manifest";
import { manifest as coreRecord } from "@repo/plugin-core-record/manifest";
import { manifest as crmStarter } from "@repo/plugin-crm-starter/manifest";
import { manifest as kanban } from "@repo/plugin-kanban/manifest";
import { manifest as postgresSource } from "@repo/plugin-postgres-source/manifest";
import { manifest as webSearch } from "@repo/plugin-web-search/manifest";

import { manifest as coreViews } from "./core/core-views";
import { manifest as managedSource } from "./core/managed-source";

/** Every first-party plugin in display order (core first). The one list. */
export const BUNDLED_MANIFESTS = [
  coreFields,
  coreViews,
  coreRecord,
  coreHome,
  coreNav,
  managedSource,
  postgresSource,
  crmStarter,
  kanban,
  copilot,
  aiEnrich,
  webSearch,
  copilotInstructions,
] as const;

export type BundledManifest = (typeof BUNDLED_MANIFESTS)[number];
export type BundledId = BundledManifest["id"];

/** Plugins whose app half lives in apps/web: the table is the host's own grid and every view type's Original (O12). Pinned by test. */
export const IN_APP_PLUGIN_IDS = ["core-views"] as const satisfies readonly BundledId[];
export type InAppPluginId = (typeof IN_APP_PLUGIN_IDS)[number];
