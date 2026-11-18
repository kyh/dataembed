import type { ProcedurePath } from "@repo/contract/procedure-path";
import { procedureNameOf } from "@repo/contract/procedure-path";
import type { AnyRouter } from "@orpc/server";
import { getRouter, Procedure } from "@orpc/server";

import { activityRouter } from "./routers/activity-router";
import { agentRouter } from "./routers/agent-router";
import { aiRouter } from "./routers/ai-router";
import { apiKeysRouter } from "./routers/api-keys-router";
import { attributesRouter } from "./routers/attributes-router";
import { connectedAppsRouter } from "./routers/connected-apps-router";
import { dataSourcesRouter } from "./routers/data-sources-router";
import { jobsRouter } from "./routers/jobs-router";
import { layoutsRouter } from "./routers/layouts-router";
import { objectsRouter } from "./routers/objects-router";
import { pluginsRouter } from "./routers/plugins-router";
import { recordsRouter } from "./routers/records-router";
import { schemaRouter } from "./routers/schema-router";
import { sqlRouter } from "./routers/sql-router";
import { viewsRouter } from "./routers/views-router";
import { workspaceRouter } from "./routers/workspace-router";
import { waitlistRouter } from "./waitlist/waitlist-router";

/** All but approvals', which replays these: importing the app router there would be a cycle. */
export const featureRouters = {
  activity: activityRouter,
  agent: agentRouter,
  ai: aiRouter,
  apiKeys: apiKeysRouter,
  attributes: attributesRouter,
  connectedApps: connectedAppsRouter,
  dataSources: dataSourcesRouter,
  jobs: jobsRouter,
  layouts: layoutsRouter,
  objects: objectsRouter,
  plugins: pluginsRouter,
  records: recordsRouter,
  schema: schemaRouter,
  sql: sqlRouter,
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
