import type { ProcedurePath } from "@repo/contract/procedure-path";
import { procedureNameOf } from "@repo/contract/procedure-path";
import type { AnyRouter } from "@orpc/server";
import { getRouter, Procedure } from "@orpc/server";

import { activityRouter } from "./activity/activity-router";
import { agentRouter } from "./agent/agent-router";
import { aiRouter } from "./ai/ai-router";
import { apiKeysRouter } from "./api-keys/api-keys-router";
import { attributesRouter } from "./object/attribute-router";
import { automationsRouter } from "./automation/automation-router";
import { bridgesRouter } from "./bridge/bridge-router";
import { connectedAppsRouter } from "./oauth/connected-apps-router";
import { dataSourcesRouter } from "./data-source/data-source-router";
import { jobsRouter } from "./job/job-router";
import { layoutsRouter } from "./layout/layout-router";
import { mcpServersRouter } from "./mcp-server/mcp-server-router";
import { objectsRouter } from "./object/object-router";
import { pluginsRouter } from "./plugin/plugin-router";
import { recordsRouter } from "./record/record-router";
import { schemaRouter } from "./schema/schema-router";
import { savedQueriesRouter } from "./sql/saved-query-router";
import { sqlRouter } from "./sql/sql-router";
import { viewsRouter } from "./view/view-router";
import { viewLinksRouter } from "./view-link/view-link-router";
import { workspaceRouter } from "./workspace/workspace-router";
import { waitlistRouter } from "./waitlist/waitlist-router";

/** All but approvals', which replays these: importing the app router there would be a cycle. */
export const featureRouters = {
  activity: activityRouter,
  agent: agentRouter,
  ai: aiRouter,
  apiKeys: apiKeysRouter,
  attributes: attributesRouter,
  automations: automationsRouter,
  bridges: bridgesRouter,
  connectedApps: connectedAppsRouter,
  dataSources: dataSourcesRouter,
  jobs: jobsRouter,
  layouts: layoutsRouter,
  mcpServers: mcpServersRouter,
  objects: objectsRouter,
  plugins: pluginsRouter,
  records: recordsRouter,
  savedQueries: savedQueriesRouter,
  schema: schemaRouter,
  sql: sqlRouter,
  viewLinks: viewLinksRouter,
  views: viewsRouter,
  waitlist: waitlistRouter,
  workspace: workspaceRouter,
};

/** Throws when there is none: every path the catalog holds names one. */
export const procedureAtPath = (router: AnyRouter, path: ProcedurePath) => {
  const procedure = getRouter(router, path);

  if (!(procedure instanceof Procedure)) {
    throw new TypeError(`No procedure at ${procedureNameOf(path)}.`);
  }

  return procedure;
};
