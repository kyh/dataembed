"use client";

import { createContext, use } from "react";
import type { ColumnDef } from "@tanstack/react-table";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { FilterCondition } from "@repo/contract/crm/filter-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import type { ColumnMenuItemsRenderer } from "@repo/datagrid/components/data-grid/data-grid-column-header";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import type { HostViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";

import type { ActionRunner } from "@/components/plugins/action-runner";

import type { groupCellUpdates } from "./grid-fields";
import type { ViewHeaderProps } from "./view-header";
import type { ViewToolbarProps } from "./view-toolbar";

/**
 * The table's module never imports the app registry (the registry binds the table), so whatever
 * reads field types reaches the table through here.
 */
export interface TableGrid {
  /** The visible ones, in order. */
  attributesById: ReadonlyMap<string, Attribute>;
  columns: ColumnDef<DataGridFeatures, RecordRow>[];
  groupCellUpdates: typeof groupCellUpdates;
  /** Adds a condition to the view's filter (Just me), past its limit nothing. */
  onFilterAdd: (condition: FilterCondition) => void;
  recordActions: PluginActionInfo[];
  renderColumnMenuItems: ColumnMenuItemsRenderer<RecordRow>;
}

/** Read by the bound `Header`, `Toolbar` and `Original`, so they stay the same components. */
export interface ViewFrame {
  clearSearch: () => void;
  grid: TableGrid;
  header: Omit<ViewHeaderProps, "add" | "count">;
  props: HostViewTypeProps;
  runAction: ActionRunner["run"];
  toolbar: Omit<ViewToolbarProps, "children">;
}

export const ViewFrameContext = createContext<ViewFrame | null>(null);

export const useViewFrame = () => {
  const frame = use(ViewFrameContext);

  if (!frame) {
    throw new Error("useViewFrame() renders only inside a records page's ObjectView.");
  }

  return frame;
};
