"use client";

import { accessAt } from "@repo/contract";
import type { SpecFilterValue } from "@repo/contract/plugin/spec-filters";
import { NO_FILTER_VALUES } from "@repo/contract/plugin/spec-filters";
import type {
  DataBinding,
  InputRef,
  PageIndex,
  SpecContext,
  SpecFilterScope,
  SpecParams,
  UiSpec,
} from "@repo/contract/plugin/ui-spec";
import { bindingProblem, resolveInputOrMissing } from "@repo/contract/plugin/ui-spec";
import { procedurePathOf } from "@repo/contract/procedure-path";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";
import { useHost } from "@repo/plugin-sdk/app";
import type { ReadState } from "@repo/plugin-sdk/read-state";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { useQueries } from "@tanstack/react-query";
import { createContext, use } from "react";

import { procedureUtilsAt } from "#/orpc/client.ts";

/**
 * A binding as the panel's nodes see it: why it can't be read here (in the words agents got as a
 * diagnostic), or the input it is read with and its read.
 */
export type BindingState =
  | { reason: string; status: "unavailable" }
  | { status: "off" }
  | { input: JsonObject; procedure: string; read: ReadState<JsonValue>; status: "readable" };

/** The plugin a spec is part of, and which part: what its page links open and "Change this…" names. */
export interface SpecSource {
  pages: PageIndex;
  part: { id: string; kind: "page" | "panel"; title: string };
  pluginId: string;
  pluginName: string;
}

interface SpecScope {
  bindings: ReadonlyMap<string, BindingState>;
  /** The record page it shows on; null on any other. */
  context: SpecContext | null;
  /** What the viewer chose in the spec's filters, and the day their periods count from. */
  filters: SpecFilterScope;
  /** The page's params, as its URL gives them; none on a panel. */
  params: SpecParams;
  /** Null where it is no plugin's (the Components gallery). */
  source: SpecSource | null;
}

const NO_PARAMS: SpecParams = {};

export const SpecScopeContext = createContext<SpecScope>({
  bindings: new Map(),
  context: null,
  filters: { today: "1970-01-01", values: NO_FILTER_VALUES },
  params: NO_PARAMS,
  source: null,
});

/** Sets one filter's value: what a filter node calls when the viewer picks. */
export const SpecFilterSetContext = createContext<
  ((name: string, value: SpecFilterValue) => void) | null
>(null);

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

export const useSpecParams: () => SpecParams = () => use(SpecScopeContext).params;

export const useSpecSource: () => SpecSource | null = () => use(SpecScopeContext).source;

export const useSpecFilters: () => SpecFilterScope = () => use(SpecScopeContext).filters;

type Plan =
  | { key: string; reason: string; status: "unavailable" }
  | { key: string; status: "off" }
  | { input: JsonObject; key: string; procedure: string; status: "readable" };

const isReadable = (plan: Plan): plan is Extract<Plan, { status: "readable" }> =>
  plan.status === "readable";

/** Why a binding or a button can't run here: `verb` is what it does there (shows, works). */
export const unresolvedReason = (missing: InputRef, verb: string) => {
  switch (missing.kind) {
    case "context": {
      return `It ${verb} on a record's page`;
    }

    case "param": {
      return `It needs the page's ${missing.name}, which its URL doesn't give`;
    }

    case "filter": {
      return `It reads the filter ${missing.ref.$filter}, which this page lacks`;
    }

    default: {
      return missing satisfies never;
    }
  }
};

const unchosenReason = (filter: string) => `It needs a ${filter} picked`;

const planOf: (
  key: string,
  binding: DataBinding,
  scope: Pick<SpecScope, "context" | "filters" | "params">,
  workspace: string,
) => Plan = (
  key: string,
  binding: DataBinding,
  scope: Pick<SpecScope, "context" | "filters" | "params">,
  workspace: string,
) => {
  const problem = bindingProblem(binding.procedure, accessAt);

  if (problem !== null) {
    return { key, reason: problem, status: "unavailable" };
  }

  const resolved = resolveInputOrMissing(
    binding.input ?? {},
    scope.context,
    scope.params,
    scope.filters,
  );

  if (resolved.ok) {
    return {
      input: { ...resolved.input, workspace },
      key,
      procedure: binding.procedure,
      status: "readable",
    };
  }

  switch (resolved.reason) {
    case "off": {
      return { key, status: "off" };
    }

    case "unchosen": {
      return { key, reason: unchosenReason(resolved.filter), status: "unavailable" };
    }

    default: {
      return { key, reason: unresolvedReason(resolved.missing, "shows"), status: "unavailable" };
    }
  }
};

/**
 * Reads a spec's bindings as the viewer, through the queries (and the cache) the app's own reads
 * use: a write that invalidates one reads it again.
 */
export const useSpecData: (
  data: UiSpec["data"],
  where: Omit<SpecScope, "bindings">,
) => SpecScope = (data: UiSpec["data"], where: Omit<SpecScope, "bindings">) => {
  const { slug } = useHost();

  const plans = Object.entries(data ?? {}).map(([key, binding]) =>
    planOf(key, binding, where, slug),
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
        if (plan.status === "off") {
          return [plan.key, { status: "off" }];
        }

        if (!isReadable(plan)) {
          return [plan.key, { reason: plan.reason, status: "unavailable" }];
        }

        const result = results[readable.indexOf(plan)];

        return [
          plan.key,
          {
            input: plan.input,
            procedure: plan.procedure,
            read: result ? readStateOf(result) : { kind: "loading" },
            status: "readable",
          },
        ];
      }),
    ),
    ...where,
  };
};
