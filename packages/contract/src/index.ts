import type { RetryLinkPluginContext } from "@orpc/client/plugins";
import type { RouterContract, RouterContractClient } from "@orpc/contract";
import { getRouterContract, ProcedureContract } from "@orpc/contract";

import type { Namespace } from "./access";
import { getAccess } from "./access";
import { activityContract } from "./activity/activity-contract";
import { agentContract } from "./agent/agent-contract";
import { aiContract, apiKeyContract } from "./ai/ai-contract";
import { approvalContract } from "./approval/approval-contract";
import { automationContract } from "./automation/automation-contract";
import { bridgeContract } from "./bridge/bridge-contract";
import { dataSourceContract } from "./data-source/data-source-contract";
import { jobContract } from "./job/job-contract";
import { layoutContract } from "./layout/layout-contract";
import { mcpServerContract } from "./mcp-server/mcp-server-contract";
import { connectedAppsContract } from "./oauth/connected-apps-contract";
import { attributeContract, objectContract } from "./object/object-contract";
import { pluginContract } from "./plugin/plugin-contract";
import { recordContract } from "./record/record-contract";
import { schemaContract } from "./schema/schema-contract";
import { savedQueryContract } from "./sql/saved-query-contract";
import { sqlContract } from "./sql/sql-contract";
import { viewContract } from "./view/view-contract";
import { viewLinkContract } from "./view-link/view-link-contract";
import { waitlistContract } from "./waitlist/waitlist-contract";
import { workspaceContract } from "./workspace/workspace-contract";

export const contract = {
  activity: activityContract,
  agent: agentContract,
  ai: aiContract,
  apiKeys: apiKeyContract,
  approvals: approvalContract,
  attributes: attributeContract,
  automations: automationContract,
  bridges: bridgeContract,
  connectedApps: connectedAppsContract,
  dataSources: dataSourceContract,
  jobs: jobContract,
  layouts: layoutContract,
  mcpServers: mcpServerContract,
  objects: objectContract,
  plugins: pluginContract,
  records: recordContract,
  savedQueries: savedQueryContract,
  schema: schemaContract,
  sql: sqlContract,
  viewLinks: viewLinkContract,
  views: viewContract,
  waitlist: waitlistContract,
  workspace: workspaceContract,
} satisfies Record<Namespace, RouterContract>;

type Contract = typeof contract;

export type ContractPath = {
  [Name in keyof Contract]: readonly [Name, keyof Contract[Name] & string];
}[keyof Contract];

export const accessAt = (path: readonly string[]) => {
  const procedure = getRouterContract(contract, path);

  return procedure instanceof ProcedureContract ? getAccess(procedure) : undefined;
};

/** A call may say how it retries: a stream (`agent.threadEvents`) reconnects as an EventSource would. */
export type ContractClient = RouterContractClient<Contract, RetryLinkPluginContext>;
