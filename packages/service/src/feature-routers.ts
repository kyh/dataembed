import type { AnyRouter } from "@orpc/server";
import { getRouter, Procedure } from "@orpc/server";
import type { ProcedurePath } from "@repo/contract/procedure-path";
import { procedureNameOf } from "@repo/contract/procedure-path";

import { actionRouter } from "./action/action-router.ts";
import { activityRouter } from "./activity/activity-router.ts";
import { aiRouter } from "./ai/ai-router.ts";
import { allowanceRouter } from "./allowance/allowance-router.ts";
import { apiKeyRouter } from "./api-key/api-key-router.ts";
import { automationRouter } from "./automation/automation-router.ts";
import { bridgeRouter } from "./bridge/bridge-router.ts";
import { connectedAppRouter } from "./connected-app/connected-app-router.ts";
import { dataSourceRouter } from "./data-source/data-source-router.ts";
import { fieldRouter } from "./field/field-router.ts";
import { invitationRouter } from "./invitation/invitation-router.ts";
import { jobRouter } from "./job/job-router.ts";
import { layoutRouter } from "./layout/layout-router.ts";
import { mcpServerRouter } from "./mcp-server/mcp-server-router.ts";
import { memberRouter } from "./member/member-router.ts";
import { objectRouter } from "./object/object-router.ts";
import { pluginRouter } from "./plugin/plugin-router.ts";
import { recordRouter } from "./record/record-router.ts";
import { savedQueryRouter } from "./saved-query/saved-query-router.ts";
import { schemaRouter } from "./schema/schema-router.ts";
import { sqlRouter } from "./sql/sql-router.ts";
import { tableCopyRouter } from "./table-copy/table-copy-router.ts";
import { threadRouter } from "./thread/thread-router.ts";
import { viewLinkRouter } from "./view-link/view-link-router.ts";
import { viewRouter } from "./view/view-router.ts";
import { waitlistRouter } from "./waitlist/waitlist-router.ts";
import { workspaceRouter } from "./workspace/workspace-router.ts";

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
