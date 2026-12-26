"use client";

import type { RouterUtils, SharedUtils } from "@orpc/tanstack-query";
import type { ContractClient, ContractPath } from "@repo/contract";
import type { ActionTarget, PluginActionSummary } from "@repo/contract/action/action-schema";
import type { ActivityEntry } from "@repo/contract/activity/activity-schema";
import type { AgentCall } from "@repo/contract/agent-catalog";
import { approvalRefInput, approveInput } from "@repo/contract/approval/approval-schema";
import type { Field } from "@repo/contract/field/field-schema";
import type { IconName } from "@repo/contract/icon";
import type { DataObject } from "@repo/contract/object/object-schema";
import type { PlaceId } from "@repo/contract/plugin/places";
import { mayCall } from "@repo/contract/procedure-access";
import type { AggregateRecordsQuery } from "@repo/contract/record/aggregate-schema";
import type { ChartKind } from "@repo/contract/record/aggregate-series";
import type {
  DataRecord,
  ListRecordsInput,
  RecordTotal,
  ReferenceLabels,
} from "@repo/contract/record/record-schema";
import { mergeReferenceLabels, referenceLabelOf } from "@repo/contract/record/record-schema";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { useMutationState, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";
import { createContext, createElement, use, useCallback, useMemo, useState } from "react";
import type { ComponentType, Context, ReactNode } from "react";

import type { ComponentBinding, EagerBinding } from "./contributions/base.ts";
import type { DataSourceTypeAppBinding } from "./contributions/data-source-types.ts";
import type { FieldValueContext } from "./contributions/field-type-app.ts";
import type {
  FieldSaveResult,
  HostPanelOptionsFormProps,
  HostPanelProps,
  PanelAppBinding,
} from "./contributions/panels.ts";
import type {
  HostViewTypeProps,
  ViewQuery,
  ViewTypeAppBinding,
} from "./contributions/view-types.ts";
import type {
  ContributionOf,
  LocalIdsOf,
  OptionsOf,
  OptionsSchemaOf,
  PluginManifest,
} from "./manifest.ts";
import type { MoreRows, NotReady } from "./read-state.ts";

export interface ActionFormProps {
  action: PluginActionSummary;
  object: DataObject | null;
  onCancel: () => void;
  onSubmit: (input: JsonObject) => void;
  submitting: boolean;
  target: ActionTarget;
}

type ViewTypeBindings<M> = [LocalIdsOf<M, "viewTypes">] extends [never]
  ? { readonly viewTypes?: never }
  : {
      readonly viewTypes: {
        readonly [I in LocalIdsOf<M, "viewTypes">]: ViewTypeAppBinding<
          OptionsSchemaOf<ContributionOf<M, "viewTypes", I>>
        >;
      };
    };

type PanelBindingOf<D> = D extends { place: infer S extends PlaceId }
  ? PanelAppBinding<S, OptionsOf<D>>
  : never;

type PanelBindings<M> = [LocalIdsOf<M, "panels">] extends [never]
  ? { readonly panels?: never }
  : {
      readonly panels: {
        readonly [I in LocalIdsOf<M, "panels">]: PanelBindingOf<ContributionOf<M, "panels", I>>;
      };
    };

type DataSourceTypeBindings<M> = [LocalIdsOf<M, "dataSourceTypes">] extends [never]
  ? { readonly dataSourceTypes?: never }
  : {
      readonly dataSourceTypes: {
        readonly [I in LocalIdsOf<M, "dataSourceTypes">]: DataSourceTypeAppBinding;
      };
    };

/** Declaring some of a kind requires every id; declaring none forbids the key; an extra id is an error. */
export type AppBindings<M extends PluginManifest> = ViewTypeBindings<M> &
  PanelBindings<M> &
  DataSourceTypeBindings<M> & {
    /** By action id; actions without one get a form from their input schema. */
    readonly actionForms?: Readonly<Record<string, ComponentType<ActionFormProps>>>;
  };

/** The erased form the app's registry stores, typed by what the host passes so render sites need no cast. */
export interface PluginAppDefinition {
  readonly bindings: {
    readonly actionForms?: Readonly<Record<string, ComponentType<ActionFormProps>>>;
    readonly dataSourceTypes?: Readonly<Record<string, DataSourceTypeAppBinding>>;
    readonly panels?: Readonly<
      Record<
        string,
        ComponentBinding<HostPanelProps> & {
          readonly OptionsForm?: ComponentType<HostPanelOptionsFormProps>;
          readonly opensAt?: (page: { pathname: string; slug: string }) => boolean;
        }
      >
    >;
    readonly viewTypes?: Readonly<Record<string, EagerBinding<HostViewTypeProps>>>;
  };
  readonly manifest: PluginManifest;
}

export const definePluginApp = <const M extends PluginManifest>(
  manifest: M,
  bindings: AppBindings<M>,
) => ({
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion, anti-slop/require-safety-comment-for-type-assertion -- the host renders a panel only in its own place, with options its own schema parsed, and a view type with options its schema parsed: exactly the props each binding was typed with
  bindings: bindings as PluginAppDefinition["bindings"],
  manifest,
});

// oxlint-disable-next-line typescript/consistent-type-definitions -- TanStack's `Register` takes a meta type assignable to Record<string, unknown>, which an interface isn't
type MutationMeta = {
  /** The caller shows the failure itself (next to a form's button, in a dialog): no error toast. */
  errorToast?: false;
  /** Queries the caller already wrote into (a grid's rows): marked stale, not refetched, so rows stay put. */
  updated?: readonly QueryKey[];
  /** A dry run: what its procedure invalidates isn't read again on success, nor waited for. */
  writesNothing?: true;
};

declare module "@tanstack/react-query" {
  interface Register {
    mutationMeta: MutationMeta;
  }
}

/**
 * What the viewer is looking at, one page at a time or none: the app's pages publish it, the
 * copilot reads it.
 */
export type PageContext =
  | { page: null }
  | { page: "home"; sections: readonly string[] }
  | { objectSlug: string; page: "object"; selectedRecordIds: readonly string[]; viewId: string }
  | { objectSlug: string; page: "record"; recordId: string; sections: readonly string[] }
  | {
      page: "plugin";
      pageId: string;
      params: Readonly<Record<string, string>>;
      pluginId: string;
      title: string;
    };

export const NO_PAGE: PageContext = { page: null };

export const PageContextValue: Context<PageContext> = createContext<PageContext>(NO_PAGE);

/** The page the viewer is on, or NO_PAGE outside one that publishes. */
export const usePageContext = () => use(PageContextValue);

export interface FieldValueProps {
  field: Field;
  /** One line, clamped (cards, related rows). */
  compact?: boolean;
  context: FieldValueContext;
  recordId: string;
  value: JsonValue | undefined;
}

export interface FieldInputProps extends FieldValueProps {
  onCommit: (value: JsonValue) => Promise<FieldSaveResult>;
}

export interface RecordLinkProps {
  children: ReactNode;
  className?: string;
  object: Pick<DataObject, "keyColumns" | "slug">;
  recordId: string;
}

export interface LinkProps {
  children: ReactNode;
  className?: string;
  href: string;
}

export interface NavLinkProps {
  children: ReactNode;
  href: string;
  /** `true`: also active on pages below `href`; a path: active at or below that path instead. */
  matchPrefix?: boolean | string;
}

export interface TimeAgoProps {
  className?: string;
  value: string;
}

export interface ActivityUndoProps {
  className?: string;
  entry: Pick<ActivityEntry, "id" | "undo">;
}

export interface ReadFallbackProps {
  /** Of the reason shown when the read failed. */
  className?: string;
  /** While loading; a skeleton when omitted. */
  loading?: ReactNode;
  read: NotReady;
}

export interface LoadMoreProps {
  className?: string;
  /** The list's `nextPageOf`. */
  more: MoreRows;
}

export interface ViewRecordsProps {
  object: DataObject;
  query: ViewQuery;
  /** Further restrict this read without editing the saved view. */
  dateRange?: ListRecordsInput["dateRange"];
  children: (page: {
    rows: readonly DataRecord[];
    referenceLabels: ReferenceLabels;
    total: RecordTotal | null;
    more: MoreRows;
  }) => ReactNode;
}

export interface AggregateChartProps {
  className?: string;
  /** Shown when no record matches. */
  empty?: string;
  /** The first grouping is the axis or the slices; a second stacks the first measure into series. */
  input: AggregateRecordsQuery;
  /** Default bar. */
  kind?: ChartKind;
}

export interface HostComponents {
  AggregateChart: ComponentType<AggregateChartProps>;
  ViewRecords: ComponentType<ViewRecordsProps>;
  /** An activity entry's Undo button, "Undone by …", or nothing when it can't be undone. */
  ActivityUndo: ComponentType<ActivityUndoProps>;
  /** The record page's editable field: writable → the type's Editor; else FieldValue (locked). */
  FieldInput: ComponentType<FieldInputProps>;
  FieldValue: ComponentType<FieldValueProps>;
  /** Closes the mobile sidebar sheet when it navigates from inside it. */
  Link: ComponentType<LinkProps>;
  /** A paged list's Load more: spins while a page or a refresh loads, says why a page failed. */
  LoadMore: ComponentType<LoadMoreProps>;
  /** The sidebar's link: shows its active state and closes the mobile sheet. */
  NavLink: ComponentType<NavLinkProps>;
  /**
   * What a read shows until it's ready (`readStateOf`): loading, or why not, with Try again only
   * where retrying can help. Inline, so it fits a heading or a stat.
   */
  ReadFallback: ComponentType<ReadFallbackProps>;
  /** Opens the record in its sheet; plain text where its object has no key, since no such record opens. */
  RecordLink: ComponentType<RecordLinkProps>;
  TimeAgo: ComponentType<TimeAgoProps>;
}

/**
 * oRPC's utils with no procedure's raw `call`, which would bypass the mutation cache, but a
 * stream's (`threads.events`): it reads nothing a query caches. A namespace keeps its own
 * `key()` and loses the `call` of each procedure below it.
 */
type WithoutRawCall<TUtils> = TUtils extends { call: (...args: never[]) => Promise<infer TOutput> }
  ? TOutput extends AsyncIterable<unknown>
    ? TUtils
    : Omit<TUtils, "call">
  : {
      [K in keyof TUtils]: K extends keyof SharedUtils<unknown>
        ? TUtils[K]
        : WithoutRawCall<TUtils[K]>;
    };

/**
 * Plugin UI's only way into the app. Every member is fixed for the workspace, so the value never
 * changes while its pages are open and no consumer re-renders because of it.
 */
export interface PluginHost {
  /** Applies an agent's finished calls' `invalidates`, failed or not; leaves the workspace if one did. */
  applyAgentCalls: (calls: readonly AgentCall[]) => Promise<void>;
  /**
   * Opens the side panel on a new copilot thread with `message` in its box, for the person to
   * read, change and send: nothing is sent until they do. Never put a secret in it.
   */
  askCopilot: (message: string) => void;
  components: HostComponents;
  fields: {
    format: (field: Field, value: JsonValue | undefined, options?: { viewer?: boolean }) => string;
    /** A field type's label, icon and line behaviour; null for a type this build lacks. */
    type: (type: string) => { icon: IconName; label: string; multiline: boolean } | null;
  };
  navigate: (href: `/${string}`, options?: { replace?: boolean }) => void;
  /**
   * Toasts a write's success with Undo, which undoes every activity entry it logged in one call;
   * a write that logged nothing toasts nothing.
   */
  offerUndo: (message: string, activityIds: readonly string[]) => void;
  /** Writes go through `mutationOptions()`, so their invalidations apply: there is no raw `call`. */
  orpc: WithoutRawCall<RouterUtils<ContractClient>>;
  showError: (problem: Error | string) => void;
  /** The workspace's slug (the URL's), for hrefs and what every call names (`workspace`). */
  slug: string;
}

export const PluginHostContext = createContext<PluginHost | null>(null);

export const useHost = () => {
  const host = use(PluginHostContext);

  if (!host) {
    throw new Error("useHost() renders only inside the app's PluginHostProvider.");
  }

  return host;
};

const selectRole = (summary: WorkspaceSummary) => summary.workspace.role;

const useWorkspaceRole = () => {
  const { orpc, slug } = useHost();

  return useSuspenseQuery({
    ...orpc.workspaces.get.queryOptions({ input: { workspace: slug } }),
    select: selectRole,
  }).data;
};

/** The workspace's objects, from objects.list (suspends like useMayCall). */
export const useObjects = () => {
  const { orpc, slug } = useHost();

  return useSuspenseQuery(orpc.objects.list.queryOptions({ input: { workspace: slug } })).data
    .objects;
};

/**
 * What field values on one surface read: the workspace's objects, and the labels a read brought
 * (`loaded`) plus those remembered since for the records no read has named yet (a record just
 * picked). A read's label wins: the record may have been renamed since. One per surface, so a
 * field's picker writes where its chip reads. Suspends like useObjects.
 */
export const useFieldValueContext: (loaded: ReferenceLabels) => FieldValueContext = (loaded) => {
  const listed = useObjects();
  const [remembered, setRemembered] = useState<ReferenceLabels>({});

  const objects = useMemo(() => new Map(listed.map((object) => [object.id, object])), [listed]);

  const remember = useCallback((targetObjectId: string, recordId: string, label: string) => {
    setRemembered((before) => ({
      ...before,
      [targetObjectId]: { ...before[targetObjectId], [recordId]: label },
    }));
  }, []);

  return useMemo(() => {
    const labels = mergeReferenceLabels([
      { referenceLabels: remembered },
      { referenceLabels: loaded },
    ]);

    return {
      labelOf: (targetObjectId, recordId) => referenceLabelOf(labels, targetObjectId, recordId),
      objects,
      remember,
    };
  }, [loaded, objects, remember, remembered]) satisfies FieldValueContext;
};

/**
 * Whether the viewer's role may call this procedure. Suspends on workspaces.get: the page prefetches
 * it settled, so server and hydration agree.
 */
export const useMayCall = (path: ContractPath) => mayCall(path, useWorkspaceRole());

/** Whether this is the public demo, open to anyone; suspends like useMayCall. */
export const useIsVisitor = () => useWorkspaceRole() === "visitor";

/** Whether to offer the viewer what the copilot would build or change: a visitor may only ask it. */
export const useMayAskForChanges = () => {
  const mayAsk = useMayCall(["threads", "start"]);
  const visitor = useIsVisitor();

  return mayAsk && !visitor;
};

/** For what renders outside a page's prefetch (the copilot) or only after a click: false until the role is known. */
export const useMayCallOnceKnown = (path: ContractPath) => {
  const { orpc, slug } = useHost();

  const role = useQuery({
    ...orpc.workspaces.get.queryOptions({ input: { workspace: slug } }),
    select: selectRole,
  }).data;

  return role !== undefined && mayCall(path, role);
};

const APPROVALS_POLL_MS = 30_000;

/** How many approvals wait for whoever may give them, kept current; 0 for everyone else. */
export const useWaitingApprovals = () => {
  const { orpc, slug } = useHost();
  const mayApprove = useMayCall(["approvals", "approve"]);

  const { data } = useQuery({
    ...orpc.approvals.pendingCount.queryOptions({ input: { workspace: slug } }),
    enabled: mayApprove,
    refetchInterval: APPROVALS_POLL_MS,
    select: ({ count }) => count,
  });

  return mayApprove ? (data ?? 0) : 0;
};

export type ApprovalDecision = "allowOnce" | "alwaysAllow" | "deny";

/**
 * The decision on its way for each approval, from whichever card sent it (Settings or a held call
 * in the copilot), so every card of that approval locks until it lands.
 */
export const useApprovalDecisions = () => {
  const { orpc } = useHost();

  const allowing = useMutationState({
    filters: { mutationKey: orpc.approvals.approve.mutationKey(), status: "pending" },
    select: (mutation) => approveInput.safeParse(mutation.state.variables),
  }).flatMap(
    (input) =>
      (input.success
        ? [[input.data.approvalId, input.data.always ? "alwaysAllow" : "allowOnce"]]
        : []) satisfies [string, ApprovalDecision][],
  );

  const denying = useMutationState({
    filters: { mutationKey: orpc.approvals.reject.mutationKey(), status: "pending" },
    select: (mutation) => approvalRefInput.safeParse(mutation.state.variables),
  }).flatMap(
    (input) =>
      (input.success ? [[input.data.approvalId, "deny"]] : []) satisfies [
        string,
        ApprovalDecision,
      ][],
  );

  return new Map([...denying, ...allowing]) satisfies ReadonlyMap<string, ApprovalDecision>;
};

export const ActivityUndo = (props: ActivityUndoProps) =>
  createElement(useHost().components.ActivityUndo, props);

export const FieldInput = (props: FieldInputProps) =>
  createElement(useHost().components.FieldInput, props);

export const FieldValue = (props: FieldValueProps) =>
  createElement(useHost().components.FieldValue, props);

export const Link = (props: LinkProps) => createElement(useHost().components.Link, props);

export const AggregateChart = (props: AggregateChartProps) =>
  createElement(useHost().components.AggregateChart, props);

export const LoadMore = (props: LoadMoreProps) =>
  createElement(useHost().components.LoadMore, props);

export const NavLink = (props: NavLinkProps) => createElement(useHost().components.NavLink, props);

export const ReadFallback = (props: ReadFallbackProps) =>
  createElement(useHost().components.ReadFallback, props);

export const RecordLink = (props: RecordLinkProps) =>
  createElement(useHost().components.RecordLink, props);

export const TimeAgo = (props: TimeAgoProps) => createElement(useHost().components.TimeAgo, props);

/** The same paged selection and pending edits as the table. The host handles loading and refusal. */
export const ViewRecords = (props: ViewRecordsProps) =>
  createElement(useHost().components.ViewRecords, props);
