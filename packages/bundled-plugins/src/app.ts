import aiFillApp from "@repo/plugin-ai-fill/app";
import calendarApp from "@repo/plugin-calendar/app";
import copilotApp from "@repo/plugin-copilot/app";
import coreHomeApp from "@repo/plugin-core-home/app";
import coreNavApp from "@repo/plugin-core-nav/app";
import coreRecordApp from "@repo/plugin-core-record/app";
import coreViewsApp from "@repo/plugin-core-views/app";
import kanbanApp from "@repo/plugin-kanban/app";
import postgresSourceApp from "@repo/plugin-postgres-source/app";
import webSearchApp from "@repo/plugin-web-search/app";

import { bindingsOf } from "./manifests.ts";

export const BUNDLED_APPS = bindingsOf([
  aiFillApp,
  calendarApp,
  copilotApp,
  coreHomeApp,
  coreNavApp,
  coreRecordApp,
  coreViewsApp,
  kanbanApp,
  postgresSourceApp,
  webSearchApp,
]);

/** Each core field type's cells, editors and config form: the host's, not a contribution. */
export { CORE_FIELD_BINDINGS } from "@repo/field-types/bindings";
