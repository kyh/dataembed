import { os } from "./orpc";
import { activityRouter } from "./routers/activity-router";
import { agentRouter } from "./routers/agent-router";
import { apiKeysRouter } from "./routers/api-keys-router";
import { approvalsRouter } from "./routers/approvals-router";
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

/** `os.router` fails to compile if any contract procedure is missing or mistyped. */
export const appRouter = os.router({
  activity: activityRouter,
  agent: agentRouter,
  apiKeys: apiKeysRouter,
  approvals: approvalsRouter,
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
});
