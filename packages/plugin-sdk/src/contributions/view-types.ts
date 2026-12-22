import type { PluginActionSummary } from "@repo/contract/action/action-schema";
import type { Field } from "@repo/contract/field/field-schema";
import type { FilterGroup, SortItem } from "@repo/contract/filter/filter-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import type { DataRecord } from "@repo/contract/record/record-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import type { View, ViewCommonConfig, ViewConfig } from "@repo/contract/view/view-schema";
import type { DataGridProps } from "@repo/datagrid/components/data-grid/data-grid";
import type { ComponentType, ReactNode } from "react";
import type { z } from "zod";

import type { EagerBinding } from "./base.ts";

export interface ViewQuery {
  filter: FilterGroup;
  search: string;
  sorts: readonly SortItem[];
  timeZone: string;
}

/** Binds a grid to this view's records, edits, menus, selection and Undo. */
export interface RecordGridProps {
  children: (model: {
    grid: DataGridProps<DataRecord>;
    count: ReactNode;
    exportMenu: ReactNode;
    rowHeightMarker: ReactNode;
    recordActions: readonly PluginActionSummary[];
    runAction: (action: PluginActionSummary, recordIds: readonly string[]) => void;
  }) => ReactNode;
}

export interface ViewHeaderProps {
  add?: { onClick: () => void; pending: boolean };
  /** The type's own controls, after the host's search, filter and sort. */
  children?: ReactNode;
  count?: ReactNode;
}

export interface ViewTypeProps<O extends z.ZodObject = z.ZodObject<Record<string, z.ZodType>>> {
  fields: readonly Field[];
  config: ViewConfig;
  /** The page header: the object, the host's search, filter and sort, then the children. */
  Header: ComponentType<ViewHeaderProps>;
  object: DataObject;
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
  RecordGrid: ComponentType<RecordGridProps>;
  /** Set when this view is showing in place of another. */
  notice?: ReactNode;
  /** Delegate to the registered table with a notice explaining the fallback. */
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
