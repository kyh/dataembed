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
import { connectedAppContract } from "./connected-app/connected-app-contract";
import { dataSourceContract } from "./data-source/data-source-contract";
import { fieldContract } from "./field/field-contract";
import { invitationContract } from "./invitation/invitation-contract";
import { jobContract } from "./job/job-contract";
import { layoutContract } from "./layout/layout-contract";
import { memberContract } from "./member/member-contract";
import { objectContract } from "./object/object-contract";
import { pluginContract } from "./plugin/plugin-contract";
import { recordContract } from "./record/record-contract";
import { schemaContract } from "./schema/schema-contract";
import { sqlContract } from "./sql/sql-contract";
import { threadContract } from "./thread/thread-contract";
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
  connectedApps: connectedAppContract,
  dataSources: dataSourceContract,
  fields: fieldContract,
  invitations: invitationContract,
  jobs: jobContract,
  layouts: layoutContract,
  members: memberContract,
  objects: objectContract,
  plugins: pluginContract,
  records: recordContract,
  schema: schemaContract,
  sql: sqlContract,
  threads: threadContract,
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
