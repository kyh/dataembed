import type { RetryLinkPluginContext } from "@orpc/client/plugins";
import type { RouterContract, RouterContractClient } from "@orpc/contract";
import { getRouterContract, ProcedureContract } from "@orpc/contract";

import type { Namespace } from "./access";
import { getAccess } from "./access";
import { actionContract } from "./action/action-contract";
import { activityContract } from "./activity/activity-contract";
import { aiContract } from "./ai/ai-contract";
import { allowanceContract } from "./allowance/allowance-contract";
import { apiKeyContract } from "./api-key/api-key-contract";
import { approvalContract } from "./approval/approval-contract";
import { automationContract } from "./automation/automation-contract";
import { bridgeContract } from "./bridge/bridge-contract";
import { connectedAppContract } from "./connected-app/connected-app-contract";
import { dataSourceContract } from "./data-source/data-source-contract";
import { fieldContract } from "./field/field-contract";
import { invitationContract } from "./invitation/invitation-contract";
import { jobContract } from "./job/job-contract";
import { layoutContract } from "./layout/layout-contract";
import { mcpServerContract } from "./mcp-server/mcp-server-contract";
import { memberContract } from "./member/member-contract";
import { objectContract } from "./object/object-contract";
import { pluginContract } from "./plugin/plugin-contract";
import { recordContract } from "./record/record-contract";
import { savedQueryContract } from "./saved-query/saved-query-contract";
import { schemaContract } from "./schema/schema-contract";
import { sqlContract } from "./sql/sql-contract";
import { tableCopyContract } from "./table-copy/table-copy-contract";
import { threadContract } from "./thread/thread-contract";
import { viewLinkContract } from "./view-link/view-link-contract";
import { viewContract } from "./view/view-contract";
import { waitlistContract } from "./waitlist/waitlist-contract";
import { workspaceContract } from "./workspace/workspace-contract";

export const contract = {
  actions: actionContract,
  activity: activityContract,
  ai: aiContract,
  allowances: allowanceContract,
  apiKeys: apiKeyContract,
  approvals: approvalContract,
  automations: automationContract,
  bridges: bridgeContract,
  connectedApps: connectedAppContract,
  dataSources: dataSourceContract,
  fields: fieldContract,
  invitations: invitationContract,
  jobs: jobContract,
  layouts: layoutContract,
  mcpServers: mcpServerContract,
  members: memberContract,
  objects: objectContract,
  plugins: pluginContract,
  records: recordContract,
  savedQueries: savedQueryContract,
  schema: schemaContract,
  sql: sqlContract,
  tableCopies: tableCopyContract,
  threads: threadContract,
  viewLinks: viewLinkContract,
  views: viewContract,
  waitlist: waitlistContract,
  workspaces: workspaceContract,
} satisfies Record<Namespace, RouterContract>;

type Contract = typeof contract;

export type ContractPath = {
  [Name in keyof Contract]: readonly [Name, keyof Contract[Name] & string];
}[keyof Contract];

export const accessAt = (path: readonly string[]) => {
  const procedure = getRouterContract(contract, path);

  return procedure instanceof ProcedureContract ? getAccess(procedure) : undefined;
};

/** A call may say how it retries: a stream (`threads.events`) reconnects as an EventSource would. */
export type ContractClient = RouterContractClient<Contract, RetryLinkPluginContext>;
