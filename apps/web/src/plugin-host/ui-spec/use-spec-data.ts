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
  UiNodeOf,
  UiSpec,
} from "@repo/contract/plugin/ui-spec";
import {
  actionProblem,
  bindingProblem,
  resolveInputOrMissing,
} from "@repo/contract/plugin/ui-spec";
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
type Plan =
  | { reason: string; status: "unavailable" }
  | { status: "off" }
  | { input: JsonObject; procedure: string; status: "readable" };

type Readable = Extract<Plan, { status: "readable" }>;

export type BindingState = Exclude<Plan, Readable> | (Readable & { read: ReadState<JsonValue> });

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

export const useSpecScope = () => use(SpecScopeContext);

/**
 * Looks a binding up by key, so a node can call it after deciding a value is a ref. A stored spec
 * may name a binding it lacks: validateUiSpec's words say so.
 */
export const useBindings = () => {
  const { bindings } = useSpecScope();

  return (key: string) =>
    bindings.get(key) ??
    ({
      reason: `No binding ${key} in data`,
      status: "unavailable",
    } satisfies BindingState);
};

const unresolvedReason = (missing: InputRef, verb: string) => {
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

export const planOf: (
  request: DataBinding | UiNodeOf<"button">["action"],
  scope: Pick<SpecScope, "context" | "filters" | "params">,
  workspace: string,
) => Plan = (request, scope, workspace) => {
  const write = "call" in request;
  const procedure = write ? request.call : request.procedure;
  const problem = write ? actionProblem(procedure, accessAt) : bindingProblem(procedure, accessAt);

  if (problem !== null) {
    return { reason: problem, status: "unavailable" };
  }

  const resolved = resolveInputOrMissing(
    request.input ?? {},
    scope.context,
    scope.params,
    scope.filters,
    write ? "write" : "read",
  );

  if (resolved.ok) {
    return { input: { ...resolved.input, workspace }, procedure, status: "readable" };
  }

  switch (resolved.reason) {
    case "off": {
      return { status: "off" };
    }

    case "unchosen": {
      const filter: string = resolved.filter;
      const reason = write ? `Pick a ${filter} first` : `It needs a ${filter} picked`;

      return { reason, status: "unavailable" };
    }

    default: {
      return {
        reason: unresolvedReason(resolved.missing, write ? "works" : "shows"),
        status: "unavailable",
      };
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
) => SpecScope = (data, where) => {
  const { slug } = useHost();

  const plans = Object.entries(data ?? {}).map(([key, binding]) => ({
    key,
    plan: planOf(binding, where, slug),
  }));

  const results = useQueries({
    queries: plans.flatMap(({ plan }) =>
      plan.status === "readable"
        ? [procedureUtilsAt(procedurePathOf(plan.procedure)).queryOptions({ input: plan.input })]
        : [],
    ),
  });

  const bindings = new Map<string, BindingState>();
  const reads = results.values();

  for (const { key, plan } of plans) {
    if (plan.status === "readable") {
      const result = reads.next();
      bindings.set(key, {
        ...plan,
        read: result.done === true ? { kind: "loading" } : readStateOf(result.value),
      });
    } else {
      bindings.set(key, plan);
    }
  }

  return { ...where, bindings };
};
