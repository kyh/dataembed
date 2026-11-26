import type { Field } from "@repo/contract/field/field-schema";
import type { FilterGroup, SortItem } from "@repo/contract/filter/filter-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { ContributionWhen } from "@repo/contract/plugin/when";
import type { JsonObject } from "@repo/contract/value/value-schema";
import type { View, ViewCommonConfig, ViewConfig } from "@repo/contract/view/view-schema";
import type { ComponentType, ReactNode } from "react";
import type { z } from "zod";

import type { ContributionBase, EagerBinding } from "./base";

export interface ViewTypeContribution<
  O extends z.ZodObject = z.ZodObject<Record<string, z.ZodType>>,
> extends ContributionBase {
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
  /** The type's own controls, after the host's search, filter and sort. */
  children?: ReactNode;
  count?: string | null;
}

export interface ViewTypeProps<O extends z.ZodObject = z.ZodObject<Record<string, z.ZodType>>> {
  fields: readonly Field[];
  config: ViewConfig;
  /** The page header: the object, the host's search, filter and sort, then the children. */
  Header: ComponentType<ViewHeaderProps>;
  object: CrmObject;
  objects: ReadonlyMap<string, CrmObject>;
  /**
   * Shows at once; saved, best effort, to the viewer's own (Just me) layer after a short pause; one
   * that fails shows Not saved, with Retry and Discard, in the host's `Header`.
   */
  onConfigChange: (change: (previous: ViewCommonConfig) => ViewCommonConfig) => void;
  onEditField: (field: Field) => void;
  /** Merged into the stored options, saved like `onConfigChange`. */
  onOptionsChange: (options: z.input<O>) => void;
  onSelectionChange: (recordIds: readonly string[]) => void;
  /** This type's options parsed; null when the stored ones no longer parse (e.g. their field is gone). */
  options: z.output<O> | null;
  /** The host's table bound to these props, to delegate to, with a notice above it. */
  Original: ComponentType<{ notice?: ReactNode }>;
  query: ViewQuery;
  view: View;
}

/**
 * Eager, never `load`: the type renders the page's tabs, and one still loading when a change
 * reaches it swaps its server HTML for a skeleton, tabs and all.
 */
export type ViewTypeAppBinding<O extends z.ZodObject = z.ZodObject<Record<string, z.ZodType>>> =
  EagerBinding<ViewTypeProps<O>>;

export type HostViewTypeProps = Omit<ViewTypeProps, "onOptionsChange" | "options"> & {
  onOptionsChange: (options: JsonObject) => void;
  options: JsonObject | null;
};
