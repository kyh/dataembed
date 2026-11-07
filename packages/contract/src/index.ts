import type { ClientContext, RouterContractClient } from "@orpc/contract";
import { getRouterContract, ProcedureContract } from "@orpc/contract";

import type { Access } from "./access";
import { getAccess } from "./access";
import { agentContract, aiContract, apiKeyContract } from "./ai/ai-contract";
import { dataSourceContract } from "./data-source/data-source-contract";
import { layoutContract } from "./layout/layout-contract";
import { connectedAppsContract } from "./oauth/connected-apps-contract";
import { attributeContract, objectContract } from "./object/object-contract";
import { pluginContract, runContract } from "./plugin/plugin-contract";
import { recordContract } from "./record/record-contract";
import { viewContract } from "./view/view-contract";
import { workspaceContract } from "./workspace/workspace-contract";

/** The API's single source of truth: @repo/service implements it, clients type against it. */
export const contract = {
  agent: agentContract,
  ai: aiContract,
  apiKeys: apiKeyContract,
  attributes: attributeContract,
  connectedApps: connectedAppsContract,
  dataSources: dataSourceContract,
  layouts: layoutContract,
  objects: objectContract,
  plugins: pluginContract,
  records: recordContract,
  runs: runContract,
  views: viewContract,
  workspace: workspaceContract,
};

type Contract = typeof contract;

/** The path of a procedure of the contract, checked when compiled: `["records", "list"]`. */
export type ContractPath = {
  [Namespace in keyof Contract]: readonly [Namespace, keyof Contract[Namespace] & string];
}[keyof Contract];

/**
 * The access the procedure at `path` (`["records", "list"]`) declares (`./access`); undefined
 * when there is no such procedure.
 */
export const accessAt = (path: readonly string[]): Access | undefined => {
  const procedure = getRouterContract(contract, path);
  return procedure instanceof ProcedureContract ? getAccess(procedure) : undefined;
};

/**
 * What a call tells the link besides its input: the workspace it acts in, by slug (the page's
 * URL names it), sent as `WORKSPACE_HEADER`. A call outside any workspace (the person's
 * workspaces, an invitation) names none. `diesWithPage` is for a write its page sends again on its
 * way out: it doesn't outlive the page as a write otherwise does (`keepalive`).
 */
export interface CallContext {
  diesWithPage?: boolean;
  workspace?: string;
}

/** A client of the contract; `TClientContext` is what each call may tell its link. */
export type ContractClient<TClientContext extends ClientContext = object> = RouterContractClient<
  typeof contract,
  TClientContext
>;
