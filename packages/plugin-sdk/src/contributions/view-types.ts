/**
 * View types: how an object's records page shows them (the table, a board). Declared in the
 * manifest with the options a view of the type takes; the app binds the component that renders
 * it. The host's table is every view type's `Original`, to delegate to.
 */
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
  /**
   * Converts to JSON Schema; may have required fields (a board's groupBy), which NewViewDialog and
   * agents supply. Unlike panel options it needn't parse {}.
   */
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
   * Changes the parts every type shares (columns, filter, sorts, row height). It shows at once and
   * saves to the viewer's own layer of the view (Just me) after a short pause, best effort.
   */
  onConfigChange: (change: (previous: ViewSharedConfig) => ViewSharedConfig) => void;
  /** Opens the field editor on a field. */
  onEditField: (attribute: Attribute) => void;
  /**
   * Replaces this type's options (merged into the stored ones by the save), saved like
   * `onConfigChange` to the viewer's own layer of the view.
   */
  onOptionsChange: (options: z.input<O>) => void;
  onSelectionChange: (recordIds: readonly string[]) => void;
  /** This type's options parsed; null when the stored ones no longer parse (e.g. their field is gone). */
  options: z.output<O> | null;
  /** The table bound to these props, with a notice above it. */
  Original: ComponentType<{ notice?: ReactNode }>;
  query: ViewQuery;
  /** The host's toolbar row (search, filter, sort, notices). Children go at its end. */
  Toolbar: ComponentType<{ children?: ReactNode }>;
  view: View;
}

/**
 * Eager, never `load`: the type renders the page's tabs (`Header`), and a change from above that
 * reaches a type whose code is still loading swaps its server HTML for a skeleton, tabs and all.
 */
export type ViewTypeAppBinding<O extends z.ZodObject = z.ZodObject> = EagerBinding<
  ViewTypeProps<O>
>;

/** What the host renders every view type with: the props, options erased to JSON (definePluginApp's one cast). */
export type HostViewTypeProps = Omit<ViewTypeProps, "onOptionsChange" | "options"> & {
  onOptionsChange: (options: JsonObject) => void;
  options: JsonObject | null;
};
