import type { RetryLinkPluginContext } from "@orpc/client/plugins";
import type { RouterContract, RouterContractClient } from "@orpc/contract";
import { getRouterContract, ProcedureContract } from "@orpc/contract";

import type { Namespace } from "./access.ts";
import { getAccess } from "./access.ts";
import { actionContract } from "./action/action-contract.ts";
import { activityContract } from "./activity/activity-contract.ts";
import { aiContract } from "./ai/ai-contract.ts";
import { allowanceContract } from "./allowance/allowance-contract.ts";
import { apiKeyContract } from "./api-key/api-key-contract.ts";
import { approvalContract } from "./approval/approval-contract.ts";
import { automationContract } from "./automation/automation-contract.ts";
import { bridgeContract } from "./bridge/bridge-contract.ts";
import { connectedAppContract } from "./connected-app/connected-app-contract.ts";
import { dataSourceContract } from "./data-source/data-source-contract.ts";
import { fieldContract } from "./field/field-contract.ts";
import { invitationContract } from "./invitation/invitation-contract.ts";
import { jobContract } from "./job/job-contract.ts";
import { layoutContract } from "./layout/layout-contract.ts";
import { mcpServerContract } from "./mcp-server/mcp-server-contract.ts";
import { memberContract } from "./member/member-contract.ts";
import { objectContract } from "./object/object-contract.ts";
import { pluginContract } from "./plugin/plugin-contract.ts";
import { recordContract } from "./record/record-contract.ts";
import { savedQueryContract } from "./saved-query/saved-query-contract.ts";
import { schemaContract } from "./schema/schema-contract.ts";
import { sqlContract } from "./sql/sql-contract.ts";
import { tableCopyContract } from "./table-copy/table-copy-contract.ts";
import { threadContract } from "./thread/thread-contract.ts";
import { viewLinkContract } from "./view-link/view-link-contract.ts";
import { viewContract } from "./view/view-contract.ts";
import { waitlistContract } from "./waitlist/waitlist-contract.ts";
import { workspaceContract } from "./workspace/workspace-contract.ts";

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
