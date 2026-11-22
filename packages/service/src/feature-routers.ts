import type { AnyRouter } from "@orpc/server";
import { getRouter, Procedure } from "@orpc/server";
import type { ProcedurePath } from "@repo/contract/procedure-path";
import { procedureNameOf } from "@repo/contract/procedure-path";

import { actionRouter } from "./action/action-router";
import { activityRouter } from "./activity/activity-router";
import { aiRouter } from "./ai/ai-router";
import { allowanceRouter } from "./allowance/allowance-router";
import { apiKeyRouter } from "./api-key/api-key-router";
import { automationRouter } from "./automation/automation-router";
import { bridgeRouter } from "./bridge/bridge-router";
import { connectedAppRouter } from "./connected-app/connected-app-router";
import { dataSourceRouter } from "./data-source/data-source-router";
import { fieldRouter } from "./field/field-router";
import { invitationRouter } from "./invitation/invitation-router";
import { jobRouter } from "./job/job-router";
import { layoutRouter } from "./layout/layout-router";
import { mcpServerRouter } from "./mcp-server/mcp-server-router";
import { memberRouter } from "./member/member-router";
import { objectRouter } from "./object/object-router";
import { pluginRouter } from "./plugin/plugin-router";
import { recordRouter } from "./record/record-router";
import { savedQueryRouter } from "./saved-query/saved-query-router";
import { schemaRouter } from "./schema/schema-router";
import { sqlRouter } from "./sql/sql-router";
import { tableCopyRouter } from "./table-copy/table-copy-router";
import { threadRouter } from "./thread/thread-router";
import { viewLinkRouter } from "./view-link/view-link-router";
import { viewRouter } from "./view/view-router";
import { waitlistRouter } from "./waitlist/waitlist-router";
import { workspaceRouter } from "./workspace/workspace-router";

/** All but approvals', which replays these: importing the app router there would be a cycle. */
export const featureRouters = {
  actions: actionRouter,
  activity: activityRouter,
  ai: aiRouter,
  allowances: allowanceRouter,
  apiKeys: apiKeyRouter,
  automations: automationRouter,
  bridges: bridgeRouter,
  connectedApps: connectedAppRouter,
  dataSources: dataSourceRouter,
  fields: fieldRouter,
  invitations: invitationRouter,
  jobs: jobRouter,
  layouts: layoutRouter,
  mcpServers: mcpServerRouter,
  members: memberRouter,
  objects: objectRouter,
  plugins: pluginRouter,
  records: recordRouter,
  savedQueries: savedQueryRouter,
  schema: schemaRouter,
  sql: sqlRouter,
  tableCopies: tableCopyRouter,
  threads: threadRouter,
  viewLinks: viewLinkRouter,
  views: viewRouter,
  waitlist: waitlistRouter,
  workspaces: workspaceRouter,
};

/** Throws when there is none: every path the catalog holds names one. */
export const procedureAtPath = (router: AnyRouter, path: ProcedurePath) => {
  const procedure = getRouter(router, path);

  if (!(procedure instanceof Procedure)) {
    throw new TypeError(`No procedure at ${procedureNameOf(path)}.`);
  }

  return procedure;
};
