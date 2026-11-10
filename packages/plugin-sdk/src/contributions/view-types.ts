import type { ComponentType, ReactNode } from "react";
import type { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { View, ViewConfig, ViewSharedConfig } from "@repo/contract/crm/view-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { ContributionWhen } from "@repo/contract/plugin/when";

import type { ContributionBase, EagerBinding } from "./base";

export interface ViewTypeContribution<
  O extends z.ZodObject = z.ZodObject,
> extends ContributionBase {
  description: string;
  /** Must convert to JSON Schema; unlike panel options it may require fields (a board's groupBy). */
  options: O;
  /** Offered only where it holds (UI only; writes check the options schema). */
  when?: ContributionWhen;
}

export interface ViewQuery {
  filter: FilterGroup;
  search: string;
  sorts: readonly SortItem[];
  timeZone: string;
}

export interface ViewHeaderProps {
  add?: { onClick: () => void; pending: boolean };
  count?: string | null;
}

export interface ViewTypeProps<O extends z.ZodObject = z.ZodObject> {
  attributes: readonly Attribute[];
  config: ViewConfig;
  /** The page header and the view switcher. */
  Header: ComponentType<ViewHeaderProps>;
  object: CrmObject;
  objects: ReadonlyMap<string, CrmObject>;
  /**
   * Shows at once; saved, best effort, to the viewer's own (Just me) layer after a short pause; one
   * that fails shows Not saved, with Retry and Discard, in the host's `Toolbar`.
   */
  onConfigChange: (change: (previous: ViewSharedConfig) => ViewSharedConfig) => void;
  onEditField: (attribute: Attribute) => void;
  /** Merged into the stored options, saved like `onConfigChange`. */
  onOptionsChange: (options: z.input<O>) => void;
  onSelectionChange: (recordIds: readonly string[]) => void;
  /** This type's options parsed; null when the stored ones no longer parse (e.g. their field is gone). */
  options: z.output<O> | null;
  /** The host's table bound to these props, to delegate to, with a notice above it. */
  Original: ComponentType<{ notice?: ReactNode }>;
  query: ViewQuery;
  /** The host's toolbar row (search, filter, sort, notices). Children go at its end. */
  Toolbar: ComponentType<{ children?: ReactNode }>;
  view: View;
}

/**
 * Eager, never `load`: the type renders the page's tabs, and one still loading when a change
 * reaches it swaps its server HTML for a skeleton, tabs and all.
 */
export type ViewTypeAppBinding<O extends z.ZodObject = z.ZodObject> = EagerBinding<
  ViewTypeProps<O>
>;

export type HostViewTypeProps = Omit<ViewTypeProps, "onOptionsChange" | "options"> & {
  onOptionsChange: (options: JsonObject) => void;
  options: JsonObject | null;
};
