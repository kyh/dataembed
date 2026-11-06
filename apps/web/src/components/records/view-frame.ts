"use client";

import { createContext, use } from "react";
import type { ColumnDef } from "@tanstack/react-table";

import type { RecordRow } from "@repo/contract/crm/value-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import type { ColumnMenuItemsRenderer } from "@repo/datagrid/components/data-grid/data-grid-column-header";
import type { DataGridFeatures } from "@repo/datagrid/lib/data-grid-features";
import type { HostViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";

import type { groupCellUpdates } from "./grid-fields";
import type { usePluginRunner } from "./use-plugin-runner";

/**
 * The table's grid as the page builds it from the field types' bindings: the table's own module
 * never imports the app registry (the registry binds the table, O12), so whatever reads field
 * types reaches the table through here.
 */
export interface TableGrid {
  /** Select, open, one per visible field, and "add field". */
  columns: ColumnDef<DataGridFeatures, RecordRow>[];
  /** Cells pasted or edited, as record updates (and the fields whose text wasn't JSON). */
  groupCellUpdates: typeof groupCellUpdates;
  /** The columns before the fields (select, open), which the view's layout leaves where they are. */
  leadingColumnIds: readonly string[];
  /** The plugin actions that run on selected records. */
  recordActions: PluginActionInfo[];
  renderColumnMenuItems: ColumnMenuItemsRenderer<RecordRow>;
}

/**
 * What the records page holds around whichever view type renders: the props every type gets (the
 * table, as each type's `Original`, renders with them), the table's grid, the object's plugin
 * runner, and the search box the table's "Clear filters" empties. The page's bound `Header`,
 * `Toolbar` and `Original` read it, so they stay the same components while the page re-renders.
 */
export interface ViewFrame {
  clearSearch: () => void;
  grid: TableGrid;
  props: HostViewTypeProps;
  runner: ReturnType<typeof usePluginRunner>;
}

export const ViewFrameContext = createContext<ViewFrame | null>(null);

export const useViewFrame = (): ViewFrame => {
  const frame = use(ViewFrameContext);
  if (!frame) {
    throw new Error("useViewFrame() renders only inside a records page's ObjectView.");
  }
  return frame;
};
