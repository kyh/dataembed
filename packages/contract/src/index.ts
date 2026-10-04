import type {
  InferContractRouterInputs,
  InferContractRouterOutputs,
  RouterContractClient,
} from "@orpc/contract";

import { searchContract } from "./search/search-contract";

/** The API's single source of truth: @repo/service implements it, clients type against it. */
export const contract = {
  search: searchContract,
};

export type Contract = typeof contract;

export type ContractClient = RouterContractClient<Contract>;

/**
 * Inference helpers for input types
 * @example
 * type GetSessionInput = RouterInputs['search']['getSession']
 *      ^? { sessionId: string }
 **/
export type RouterInputs = InferContractRouterInputs<Contract>;

/**
 * Inference helpers for output types
 * @example
 * type ListSessionsOutput = RouterOutputs['search']['listSessions']
 *      ^? { sessions: (SearchSession & { resultCount: number })[] }
 **/
export type RouterOutputs = InferContractRouterOutputs<Contract>;
