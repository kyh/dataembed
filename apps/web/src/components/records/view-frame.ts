"use client";

import { createContext, use } from "react";
import type { ColumnDef } from "@tanstack/react-table";

import type { CrmRecord } from "@repo/contract/record/record-schema";
import type { Field } from "@repo/contract/field/field-schema";
import type { PluginActionSummary } from "@repo/contract/action/action-schema";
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
  fieldsById: ReadonlyMap<string, Field>;
  columns: ColumnDef<DataGridFeatures, CrmRecord>[];
  groupCellUpdates: typeof groupCellUpdates;
  recordActions: PluginActionSummary[];
  renderColumnMenuItems: ColumnMenuItemsRenderer<CrmRecord>;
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
