import type {
  InferContractRouterInputs,
  InferContractRouterOutputs,
  RouterContractClient,
} from "@orpc/contract";

import { agentContract, aiContract, apiKeyContract } from "./ai/ai-contract";
import { dataSourceContract } from "./data-source/data-source-contract";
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
  dataSources: dataSourceContract,
  objects: objectContract,
  plugins: pluginContract,
  records: recordContract,
  runs: runContract,
  views: viewContract,
  workspace: workspaceContract,
};

export type Contract = typeof contract;

export type ContractClient = RouterContractClient<Contract>;

/**
 * Inference helpers for input types
 * @example
 * type ListRecordsInput = RouterInputs['records']['list']
 **/
export type RouterInputs = InferContractRouterInputs<Contract>;

/**
 * Inference helpers for output types
 * @example
 * type RecordPage = RouterOutputs['records']['list']
 **/
export type RouterOutputs = InferContractRouterOutputs<Contract>;
