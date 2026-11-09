import { activityRouter } from "./routers/activity-router";
import { agentRouter } from "./routers/agent-router";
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
