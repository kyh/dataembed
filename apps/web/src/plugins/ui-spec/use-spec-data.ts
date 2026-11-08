"use client";

import { createContext, use } from "react";
import { useQueries } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";

import { accessAt } from "@repo/contract";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { procedurePathOf } from "@repo/contract/plugin/frame-bridge";
import type { DataBinding, SpecContext, UiSpec } from "@repo/contract/plugin/ui-spec";
import { bindingProblem, resolveInput } from "@repo/contract/plugin/ui-spec";
import { useHost } from "@repo/plugin-sdk/app";
import { procedureUtilsAt } from "@/orpc/client";

/** A binding as the panel's nodes see it: the input it is read with, and its answer so far. */
export type BindingState =
  | { reason: string; status: "unavailable" }
  | { input: JsonObject; status: "pending" }
  | { error: Error; input: JsonObject; status: "error" }
  | { data: JsonValue; input: JsonObject; status: "success" };

export interface SpecScope {
  bindings: ReadonlyMap<string, BindingState>;
  /** The record page the panel shows on; null on any other. */
  context: SpecContext | null;
}

export const SpecScopeContext = createContext<SpecScope>({ bindings: new Map(), context: null });

export const useSpecScope = () => use(SpecScopeContext);

type Plan =
  | { key: string; reason: string; status: "unavailable" }
  | { input: JsonObject; key: string; procedure: string; status: "readable" };

const isReadable = (plan: Plan): plan is Extract<Plan, { status: "readable" }> =>
  plan.status === "readable";

/** How the viewer reads a binding here, or why they can't. The host names the workspace. */
const planOf = (
  key: string,
  binding: DataBinding,
  context: SpecContext | null,
  workspace: string,
): Plan => {
  const problem = bindingProblem(binding.procedure, accessAt);
  if (problem !== null) {
    return { key, reason: problem, status: "unavailable" };
  }
  const input = resolveInput(binding.input ?? {}, context);
  return input === null
    ? { key, reason: "It shows on a record's page", status: "unavailable" }
    : { input: { ...input, workspace }, key, procedure: binding.procedure, status: "readable" };
};

const stateOf = (
  input: JsonObject,
  result: UseQueryResult<JsonValue, Error> | undefined,
): BindingState => {
  if (result?.isSuccess) {
    return { data: result.data, input, status: "success" };
  }
  return result?.isError
    ? { error: result.error, input, status: "error" }
    : { input, status: "pending" };
};

/**
 * Reads a spec's bindings as the viewer, through the queries (and the cache) the app's own reads
 * use: a write that invalidates one reads it again.
 */
export const useSpecData = (data: UiSpec["data"], context: SpecContext | null): SpecScope => {
  const { slug } = useHost();
  const plans = Object.entries(data ?? {}).map(([key, binding]) =>
    planOf(key, binding, context, slug),
  );
  const readable = plans.filter(isReadable);
  const results = useQueries({
    queries: readable.map(({ input, procedure }) =>
      procedureUtilsAt(procedurePathOf(procedure)).queryOptions({ input }),
    ),
  });
  return {
    bindings: new Map(
      plans.map((plan): [string, BindingState] => [
        plan.key,
        isReadable(plan)
          ? stateOf(plan.input, results[readable.indexOf(plan)])
          : { reason: plan.reason, status: "unavailable" },
      ]),
    ),
    context,
  };
};
