import type {
  InferContractRouterInputs,
  InferContractRouterOutputs,
  RouterContract,
  RouterContractClient,
} from "@orpc/contract";
import { getRouterContract, ProcedureContract } from "@orpc/contract";

import type { Access, Namespace } from "./access";
import { getAccess } from "./access";
import { activityContract } from "./activity/activity-contract";
import { agentContract } from "./agent/agent-contract";
import { apiKeyContract } from "./ai/ai-contract";
import { approvalContract } from "./approval/approval-contract";
import { dataSourceContract } from "./data-source/data-source-contract";
import { jobContract } from "./job/job-contract";
import { layoutContract } from "./layout/layout-contract";
import { connectedAppsContract } from "./oauth/connected-apps-contract";
import { attributeContract, objectContract } from "./object/object-contract";
import { pluginContract } from "./plugin/plugin-contract";
import { recordContract } from "./record/record-contract";
import { schemaContract } from "./schema/schema-contract";
import { sqlContract } from "./sql/sql-contract";
import { viewContract } from "./view/view-contract";
import { waitlistContract } from "./waitlist/waitlist-contract";
import { workspaceContract } from "./workspace/workspace-contract";

/** The API's single source of truth: @repo/service implements it, clients type against it. */
export const contract = {
  activity: activityContract,
  agent: agentContract,
  apiKeys: apiKeyContract,
  approvals: approvalContract,
  attributes: attributeContract,
  connectedApps: connectedAppsContract,
  dataSources: dataSourceContract,
  jobs: jobContract,
  layouts: layoutContract,
  objects: objectContract,
  plugins: pluginContract,
  records: recordContract,
  schema: schemaContract,
  sql: sqlContract,
  views: viewContract,
  waitlist: waitlistContract,
  workspace: workspaceContract,
} satisfies Record<Namespace, RouterContract>;

type Contract = typeof contract;

/** The path of a procedure of the contract, checked when compiled: `["records", "list"]`. */
export type ContractPath = {
  [Name in keyof Contract]: readonly [Name, keyof Contract[Name] & string];
}[keyof Contract];

/**
 * The access the procedure at `path` (`["records", "list"]`) declares (`./access`); undefined
 * when there is no such procedure.
 */
export const accessAt = (path: readonly string[]): Access | undefined => {
  const procedure = getRouterContract(contract, path);
  return procedure instanceof ProcedureContract ? getAccess(procedure) : undefined;
};

export type ContractClient = RouterContractClient<Contract>;

export type RouterInputs = InferContractRouterInputs<Contract>;

export type RouterOutputs = InferContractRouterOutputs<Contract>;
