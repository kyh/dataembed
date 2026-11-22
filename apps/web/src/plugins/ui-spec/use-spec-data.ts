"use client";

import { createContext, use } from "react";
import { useQueries } from "@tanstack/react-query";

import { accessAt } from "@repo/contract";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";
import type { DataBinding, SpecContext, UiSpec } from "@repo/contract/plugin/ui-spec";
import { bindingProblem, resolveInput } from "@repo/contract/plugin/ui-spec";
import { procedurePathOf } from "@repo/contract/procedure-path";
import { useHost } from "@repo/plugin-sdk/app";
import type { ReadState } from "@repo/plugin-sdk/read-state";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { procedureUtilsAt } from "@/orpc/client";

/**
 * A binding as the panel's nodes see it: why it can't be read here (in the words agents got as a
 * diagnostic), or the input it is read with and its read.
 */
export type BindingState =
  | { reason: string; status: "unavailable" }
  | { input: JsonObject; read: ReadState<JsonValue>; status: "readable" };

interface SpecScope {
  bindings: ReadonlyMap<string, BindingState>;
  /** The record page the panel shows on; null on any other. */
  context: SpecContext | null;
}

export const SpecScopeContext = createContext<SpecScope>({ bindings: new Map(), context: null });

/**
 * Looks a binding up by key, so a node can call it after deciding a value is a ref. A stored spec
 * may name a binding it lacks: validateUiSpec's words say so.
 */
export const useBindings: () => (key: string) => BindingState = () => {
  const { bindings } = use(SpecScopeContext);

  return ((key) =>
    bindings.get(key) ?? {
      reason: `No binding ${key} in data`,
      status: "unavailable",
    }) satisfies (key: string) => BindingState;
};

export const useSpecContext: () => SpecContext | null = () => use(SpecScopeContext).context;

type Plan =
  | { key: string; reason: string; status: "unavailable" }
  | { input: JsonObject; key: string; procedure: string; status: "readable" };

const isReadable = (plan: Plan): plan is Extract<Plan, { status: "readable" }> =>
  plan.status === "readable";

const planOf: (
  key: string,
  binding: DataBinding,
  context: SpecContext | null,
  workspace: string,
) => Plan = (key: string, binding: DataBinding, context: SpecContext | null, workspace: string) => {
  const problem = bindingProblem(binding.procedure, accessAt);

  if (problem !== null) {
    return { key, reason: problem, status: "unavailable" };
  }

  const input = resolveInput(binding.input ?? {}, context);

  return input === null
    ? { key, reason: "It shows on a record's page", status: "unavailable" }
    : { input: { ...input, workspace }, key, procedure: binding.procedure, status: "readable" };
};

/**
 * Reads a spec's bindings as the viewer, through the queries (and the cache) the app's own reads
 * use: a write that invalidates one reads it again.
 */
export const useSpecData: (data: UiSpec["data"], context: SpecContext | null) => SpecScope = (
  data: UiSpec["data"],
  context: SpecContext | null,
) => {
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
      plans.map<[string, BindingState]>((plan) => {
        if (!isReadable(plan)) {
          return [plan.key, { reason: plan.reason, status: "unavailable" }];
        }

        const result = results[readable.indexOf(plan)];

        return [
          plan.key,
          {
            input: plan.input,
            read: result ? readStateOf(result) : { kind: "loading" },
            status: "readable",
          },
        ];
      }),
    ),
    context,
  };
};
