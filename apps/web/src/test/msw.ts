import type { InferClientInputs, InferClientOutputs } from "@orpc/client";
import type { ContractClient } from "@repo/contract";
import type { HttpResponseResolver, PathParams } from "msw";
import { http } from "msw";
import { setupServer } from "msw/node";

/** The app server for component suites: each test answers the requests it expects with `server.use`. */
export const server = setupServer();

type Inputs = InferClientInputs<ContractClient>;

type Outputs = InferClientOutputs<ContractClient>;

/**
 * Answers one procedure as the RPC link calls it: a POST to `/api/orpc/<namespace>/<procedure>`
 * whose body and answer carry the contract's input and output under `json`.
 */
export const rpc = <
  Namespace extends keyof Inputs,
  Procedure extends keyof Inputs[Namespace] & keyof Outputs[Namespace] & string,
>(
  namespace: Namespace,
  procedure: Procedure,
  resolver: HttpResponseResolver<
    PathParams,
    { json: Inputs[Namespace][Procedure] },
    { json: Outputs[Namespace][Procedure] }
  >,
) => http.post(`*/api/orpc/${namespace}/${procedure}`, resolver);

/** A procedure's refusal as the RPC link reads it: an oRPC error under `json`, with its status. */
export const rpcRefusal = (
  status: number,
  error: { code: string; defined: boolean; message: string; data?: unknown },
) => Response.json({ json: error }, { status });
