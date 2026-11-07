"use client";

/**
 * Client-side plugin API. A plugin's `src/app.tsx` exports `definePluginApp(manifest, bindings)`:
 * one binding for each UI id its manifest declares (field types, view types, panels, the kinds
 * people connect), checked by the compiler both ways, plus optional action forms.
 *
 * Plugin UI reaches the app only through the host API below: `useHost()` (a stable value per
 * workspace: the oRPC utils, host components, field formatting, navigation) and the hooks that
 * read what changes where it renders (`useMayCall`, `usePageContext`).
 */
import { createContext, createElement, use } from "react";
import type { ComponentType, Context, ReactNode } from "react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";
import type { RouterUtils } from "@orpc/tanstack-query";

import type { CallContext, ContractClient, ContractPath } from "@repo/contract";
import type { ProcedurePath } from "@repo/contract/agent-catalog";
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { CellMeta, JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import type { IconName } from "@repo/contract/icon";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { ActionTarget, PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import type { SlotId } from "@repo/contract/plugin/slots";
import { mayCall } from "@repo/contract/procedure-access";
import type { MemberRole, WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";

import type { DataSourceKindAppBinding } from "./contributions/data-source-kinds";
import type { FieldTypeAppBinding, FieldValueContext } from "./contributions/field-type-app";
import type {
  HostPanelOptionsFormProps,
  HostPanelProps,
  PanelAppBinding,
} from "./contributions/panels";
import type { ComponentBinding, EagerBinding } from "./contributions/base";
import type { HostViewTypeProps, ViewTypeAppBinding } from "./contributions/view-types";
import type {
  ConnectableKindIdsOf,
  ContributionOf,
  LocalIdsOf,
  OptionsOf,
  OptionsSchemaOf,
  PluginManifest,
} from "./manifest";

export interface ActionFormProps {
  action: PluginActionInfo;
  object: CrmObject | null;
  onCancel: () => void;
  onSubmit: (input: JsonObject) => void;
  submitting: boolean;
  target: ActionTarget;
}

// ─── bindings ─────────────────────────────────────────────────────────────────

type FieldTypeBindings<M> = [LocalIdsOf<M, "fieldTypes">] extends [never]
  ? { readonly fieldTypes?: never }
  : { readonly fieldTypes: { readonly [I in LocalIdsOf<M, "fieldTypes">]: FieldTypeAppBinding } };

type ViewTypeBindings<M> = [LocalIdsOf<M, "viewTypes">] extends [never]
  ? { readonly viewTypes?: never }
  : {
      readonly viewTypes: {
        readonly [I in LocalIdsOf<M, "viewTypes">]: ViewTypeAppBinding<
          OptionsSchemaOf<ContributionOf<M, "viewTypes", I>>
        >;
      };
    };

type PanelBindingOf<D> = D extends { slot: infer S extends SlotId }
  ? PanelAppBinding<S, OptionsOf<D>>
  : never;

type PanelBindings<M> = [LocalIdsOf<M, "panels">] extends [never]
  ? { readonly panels?: never }
  : {
      readonly panels: {
        readonly [I in LocalIdsOf<M, "panels">]: PanelBindingOf<ContributionOf<M, "panels", I>>;
      };
    };

type KindBindings<M> = [ConnectableKindIdsOf<M>] extends [never]
  ? { readonly dataSourceKinds?: never }
  : {
      readonly dataSourceKinds: {
        readonly [I in ConnectableKindIdsOf<M>]: DataSourceKindAppBinding;
      };
    };

/** Declaring some of a kind requires every id; declaring none forbids the key; an extra id is an error. */
export type AppBindings<M extends PluginManifest> = FieldTypeBindings<M> &
  ViewTypeBindings<M> &
  PanelBindings<M> &
  KindBindings<M> & {
    /** By action id; actions without one get a form from their input schema. */
    readonly actionForms?: Readonly<Record<string, ComponentType<ActionFormProps>>>;
  };

/**
 * Erased form the web registry stores, typed by what the host actually passes (HostPanelProps,
 * HostViewTypeProps), so render sites need no cast.
 */
export interface PluginAppDefinition {
  readonly bindings: {
    readonly actionForms?: Readonly<Record<string, ComponentType<ActionFormProps>>>;
    readonly dataSourceKinds?: Readonly<Record<string, DataSourceKindAppBinding>>;
    readonly fieldTypes?: Readonly<Record<string, FieldTypeAppBinding>>;
    readonly panels?: Readonly<
      Record<
        string,
        ComponentBinding<HostPanelProps> & {
          readonly OptionsForm?: ComponentType<HostPanelOptionsFormProps>;
        }
      >
    >;
    readonly viewTypes?: Readonly<Record<string, EagerBinding<HostViewTypeProps>>>;
  };
  readonly manifest: PluginManifest;
}

/**
 * The plugin's app entry. The one app-side erasure: the host passes each panel its own slot's
 * context (a section moves only between slots sharing a context type) and options parsed by that
 * contribution's schema, and each view type options parsed by its own schema.
 */
export const definePluginApp = <const M extends PluginManifest>(
  manifest: M,
  bindings: AppBindings<M>,
): PluginAppDefinition => ({
  // SAFETY: the host renders a panel only in its own slot (or one sharing that slot's context
  // type), with options its own schema parsed, and a view type with options its schema parsed —
  // exactly the props each binding was typed with.
  bindings: bindings as PluginAppDefinition["bindings"],
  manifest,
});

// ─── mutations ──────────────────────────────────────────────────────────────

/** What a mutation may say about itself (`meta`), on top of its procedure's effects. */
// oxlint-disable-next-line typescript/consistent-type-definitions -- TanStack's `Register` takes a meta type assignable to Record<string, unknown>, which an interface isn't
export type MutationMeta = {
  /** The caller shows the failure itself (next to a form's button, in a dialog): no error toast. */
  errorToast?: false;
  /**
   * Queries the caller already wrote the answer into (a grid's own rows): marked stale but not
   * refetched when their family refreshes, so the rows a person just touched stay where they are.
   */
  updated?: readonly QueryKey[];
};

declare module "@tanstack/react-query" {
  interface Register {
    mutationMeta: MutationMeta;
  }
}

// ─── host API: the only way plugin UI reaches the app ─────────────────────────

/** The kind of page the viewer is on (not a layout surface: an object's records page has no layout). */
export type PageKind = "home" | "object" | "record";

/** What the viewer is looking at: the app's pages publish it, the copilot reads it. */
export interface PageContext {
  objectId: string | null;
  objectSlug: string | null;
  page: PageKind | null;
  recordId: string | null;
  /** Ids of the sections the page shows, in order. */
  sections: readonly string[];
  selectedRecordIds: readonly string[];
  viewId: string | null;
}

export const EMPTY_PAGE_CONTEXT: PageContext = {
  objectId: null,
  objectSlug: null,
  page: null,
  recordId: null,
  sections: [],
  selectedRecordIds: [],
  viewId: null,
};

/** The page context the app's PageContextProvider publishes (apps/web/src/components/app/page-context.tsx). */
export const PageContextValue: Context<PageContext> = createContext(EMPTY_PAGE_CONTEXT);

/** The current page context (empty outside a page that publishes one). */
export const usePageContext = (): PageContext => use(PageContextValue);

export interface FieldValueProps {
  attribute: Attribute;
  /** One line, clamped (cards, related rows). */
  compact?: boolean;
  context: FieldValueContext;
  meta: CellMeta | null;
  recordId: string;
  value: JsonValue | undefined;
}

export interface FieldInputProps extends FieldValueProps {
  onCommit: (value: JsonValue, label?: string) => void;
  onRun: (() => void) | null;
}

export interface RecordLinkProps {
  children: ReactNode;
  className?: string;
  object: Pick<CrmObject, "slug">;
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
  matchPrefix?: boolean;
}

export interface TimeAgoProps {
  className?: string;
  value: string;
}

export interface HostComponents {
  /** The record page's editable field: writable → the type's Editor; else FieldValue (locked). */
  FieldInput: ComponentType<FieldInputProps>;
  FieldValue: ComponentType<FieldValueProps>;
  /** Closes the mobile sidebar sheet when it navigates from inside it. */
  Link: ComponentType<LinkProps>;
  /** The sidebar's link: active state, and closes the mobile sheet (the sidebar's onNavigate). */
  NavLink: ComponentType<NavLinkProps>;
  RecordLink: ComponentType<RecordLinkProps>;
  TimeAgo: ComponentType<TimeAgoProps>;
}

/** A tool call an agent finished: the procedure it called, with the input it took. */
export interface AgentCall {
  input: unknown;
  path: ProcedurePath;
}

/**
 * What the app gives plugin UI: only members fixed for the workspace, so the value never
 * changes while a workspace's pages are open and no consumer re-renders because of it.
 */
export interface PluginHost {
  /** Applies finished agent calls' effects (mutation-effects.ts), leaving the workspace when one did. */
  applyAgentCalls: (calls: readonly AgentCall[]) => Promise<void>;
  components: HostComponents;
  /** Opens the app's "New object" dialog. */
  createObject: () => void;
  fields: {
    format: (
      attribute: Attribute,
      value: JsonValue | undefined,
      options?: { viewer?: boolean },
    ) => string;
    /** A field type's label, icon and line behaviour; null for a type this build lacks. */
    type: (type: string) => { icon: IconName; label: string; multiline: boolean } | null;
  };
  navigate: (href: `/${string}`, options?: { replace?: boolean }) => void;
  /**
   * Reads (`queryOptions`) and writes (`mutationOptions()`, so mutation-effects.ts applies them).
   * `.call` only for a read that mustn't be cached (the copilot's token): boundaries.test.ts pins it.
   */
  orpc: RouterUtils<ContractClient<CallContext>>;
  /** mutation-effects.ts readsRefreshed on the host's query client. */
  readsRefreshed: (keys: readonly QueryKey[]) => Promise<void>;
  /** The app's error toast (a write's refusal, a failed load). */
  showError: (problem: Error | string) => void;
  /** The workspace's slug (the URL's), for hrefs and a raw call's context. */
  slug: string;
}

export const PluginHostContext = createContext<PluginHost | null>(null);

export const useHost = (): PluginHost => {
  const host = use(PluginHostContext);
  if (!host) {
    throw new Error("useHost() renders only inside the app's PluginHostProvider.");
  }
  return host;
};

const selectRole = (summary: WorkspaceSummary) => summary.workspace.role;

/** The viewer's role, from workspace.get (suspends: the page prefetches it settled, so server and hydration agree). */
export const useWorkspaceRole = (): MemberRole => {
  const { orpc } = useHost();
  return useSuspenseQuery({
    ...orpc.workspace.get.queryOptions({ input: {} }),
    select: selectRole,
  }).data;
};

/** Whether the viewer may call `path` (`mayCall` from @repo/contract/procedure-access); suspends like useWorkspaceRole. */
export const useMayCall = (path: ContractPath): boolean => mayCall(path, useWorkspaceRole());

/** For what renders outside a page's prefetch (the copilot) or only after a click: false until the role is known. */
export const useMayCallOnceKnown = (path: ContractPath): boolean => {
  const { orpc } = useHost();
  const role = useQuery({
    ...orpc.workspace.get.queryOptions({ input: {} }),
    select: selectRole,
  }).data;
  return role !== undefined && mayCall(path, role);
};

export const FieldInput = (props: FieldInputProps) =>
  createElement(useHost().components.FieldInput, props);
export const FieldValue = (props: FieldValueProps) =>
  createElement(useHost().components.FieldValue, props);
export const Link = (props: LinkProps) => createElement(useHost().components.Link, props);
export const NavLink = (props: NavLinkProps) => createElement(useHost().components.NavLink, props);
export const RecordLink = (props: RecordLinkProps) =>
  createElement(useHost().components.RecordLink, props);
export const TimeAgo = (props: TimeAgoProps) => createElement(useHost().components.TimeAgo, props);
