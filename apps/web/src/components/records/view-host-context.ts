"use client";

import type { PluginActionSummary } from "@repo/contract/action/action-schema";
import type { Field } from "@repo/contract/field/field-schema";
import type { FilterCondition } from "@repo/contract/filter/filter-schema";
import type { CrmRecord } from "@repo/contract/record/record-schema";
import type { ColumnMenuItemsRenderer } from "@repo/datagrid/components/data-grid/data-grid-column-header";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import type { HostViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";
import type { ColumnDef } from "@tanstack/react-table";
import { createContext, use } from "react";
import type { ReactNode } from "react";

import type { ActionRunner } from "#/plugin-host/action-runner.tsx";

import type { groupAppCellUpdates } from "./grid-field-types.ts";
import type { ViewHeaderProps } from "./view-header.tsx";
import type { ViewToolbarProps } from "./view-toolbar.tsx";

/**
 * The table's module never imports the app registry (the registry binds the table), so whatever
 * reads field types reaches the table through here.
 */
export interface TableGrid {
  /** The visible ones, in order. */
  fieldsById: ReadonlyMap<string, Field>;
  columns: ColumnDef<DataGridFeatures, CrmRecord>[];
  groupCellUpdates: typeof groupAppCellUpdates;
  /** Adds a condition to the view's filter (Just me), past its limit nothing. */
  onFilterAdd: (condition: FilterCondition) => void;
  recordActions: PluginActionSummary[];
  renderColumnMenuItems: ColumnMenuItemsRenderer<CrmRecord>;
}

/** Read by the bound `Header`, `Toolbar` and `Original`, so they stay the same components. */
export interface ViewHostValue {
  clearSearch: () => void;
  grid: TableGrid;
  header: Omit<ViewHeaderProps, "add" | "children" | "count" | "views">;
  props: HostViewTypeProps;
  runAction: ActionRunner["run"];
  toolbar: Omit<ViewToolbarProps, "children">;
  /** The object's views as tabs, under the page header. */
  views: ReactNode;
}

export const ViewHostContext = createContext<ViewHostValue | null>(null);

export const useViewHost = () => {
  const host = use(ViewHostContext);

  if (!host) {
    throw new Error("useViewHost() renders only inside an object page's ViewHost.");
  }

  return host;
};
