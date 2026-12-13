import aiFillApp from "@repo/plugin-ai-fill/app";
import calendarApp from "@repo/plugin-calendar/app";
import copilotApp from "@repo/plugin-copilot/app";
import coreHomeApp from "@repo/plugin-core-home/app";
import coreNavApp from "@repo/plugin-core-nav/app";
import coreRecordApp from "@repo/plugin-core-record/app";
import kanbanApp from "@repo/plugin-kanban/app";
import postgresSourceApp from "@repo/plugin-postgres-source/app";
import type { PluginAppDefinition } from "@repo/plugin-sdk/app";
import webSearchApp from "@repo/plugin-web-search/app";

import type { BundledId, InAppPluginId } from "./manifests.ts";

export const BUNDLED_APPS = {
  "ai-fill": aiFillApp,
  calendar: calendarApp,
  copilot: copilotApp,
  "core-home": coreHomeApp,
  "core-nav": coreNavApp,
  "core-record": coreRecordApp,
  kanban: kanbanApp,
  "postgres-source": postgresSourceApp,
  "sales-sample": null,
  "web-search": webSearchApp,
} as const satisfies Record<Exclude<BundledId, InAppPluginId>, PluginAppDefinition | null>;

/** Each core field type's cells, editors and config form: the host's, not a contribution. */
export { CORE_FIELD_BINDINGS } from "@repo/field-types/bindings";
