import {
  cellSelectionFeature,
  columnOrderingFeature,
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  metaHelper,
  rowSelectionFeature,
  rowSortingFeature,
  tableFeatures,
} from "@tanstack/react-table";
import type { CellData, RowData, TableFeature, TableFeatures } from "@tanstack/react-table";

import type { DataGridColumnMeta } from "./data-grid-types.ts";
import { dataGridCellEditingFeature } from "./features/cell-editing-feature.ts";
import type {
  Cell_DataGridCellEditing,
  Column_DataGridCellEditing,
  ColumnDef_DataGridCellEditing,
  Table_DataGridCellEditing,
  TableOptions_DataGridCellEditing,
  TableState_DataGridCellEditing,
} from "./features/cell-editing-feature.ts";
import { dataGridClipboardFeature } from "./features/clipboard-feature.ts";
import type {
  Table_DataGridClipboard,
  TableOptions_DataGridClipboard,
  TableState_DataGridClipboard,
} from "./features/clipboard-feature.ts";
import { dataGridColumnOrderingFeature } from "./features/column-ordering-feature.ts";
import type {
  Column_DataGridColumnOrdering,
  ColumnDef_DataGridColumnOrdering,
} from "./features/column-ordering-feature.ts";
import { dataGridDataFeature } from "./features/data-feature.ts";
import type {
  Cell_DataGridData,
  Table_DataGridData,
  TableOptions_DataGridData,
  TableState_DataGridData,
} from "./features/data-feature.ts";
import { dataGridNavigationFeature } from "./features/navigation-feature.ts";
import type {
  Table_DataGridNavigation,
  TableOptions_DataGridNavigation,
} from "./features/navigation-feature.ts";
import { dataGridRowHeightFeature } from "./features/row-height-feature.ts";
import type {
  Table_DataGridRowHeight,
  TableOptions_DataGridRowHeight,
  TableState_DataGridRowHeight,
} from "./features/row-height-feature.ts";
import { dataGridSelectionFeature } from "./features/selection-feature.ts";
import type {
  Table_DataGridSelection,
  TableOptions_DataGridSelection,
  TableState_DataGridSelection,
} from "./features/selection-feature.ts";

declare module "@tanstack/react-table" {
  interface Plugins {
    dataGridCellEditingFeature: TableFeature;
    dataGridClipboardFeature: TableFeature;
    dataGridColumnOrderingFeature: TableFeature;
    dataGridDataFeature: TableFeature;
    dataGridNavigationFeature: TableFeature;
    dataGridRowHeightFeature: TableFeature;
    dataGridSelectionFeature: TableFeature;
  }

  interface TableState_FeatureMap {
    dataGridCellEditingFeature: TableState_DataGridCellEditing;
    dataGridClipboardFeature: TableState_DataGridClipboard;
    dataGridDataFeature: TableState_DataGridData;
    dataGridRowHeightFeature: TableState_DataGridRowHeight;
    dataGridSelectionFeature: TableState_DataGridSelection;
  }

  interface TableOptions_FeatureMap<
    in out TFeatures extends TableFeatures,
    in out TData extends RowData,
  > {
    dataGridCellEditingFeature: TableOptions_DataGridCellEditing;
    dataGridClipboardFeature: TableOptions_DataGridClipboard;
    dataGridDataFeature: TableOptions_DataGridData<TData>;
    dataGridNavigationFeature: TableOptions_DataGridNavigation;
    dataGridRowHeightFeature: TableOptions_DataGridRowHeight;
    dataGridSelectionFeature: TableOptions_DataGridSelection;
  }

  interface ColumnDef_FeatureMap<
    in out TFeatures extends TableFeatures,
    in out TData extends RowData,
    TValue extends CellData,
  > {
    dataGridCellEditingFeature: ColumnDef_DataGridCellEditing;
    dataGridColumnOrderingFeature: ColumnDef_DataGridColumnOrdering;
  }

  interface Table_FeatureMap<in out TFeatures extends TableFeatures, in out TData extends RowData> {
    dataGridCellEditingFeature: Table_DataGridCellEditing;
    dataGridClipboardFeature: Table_DataGridClipboard;
    dataGridDataFeature: Table_DataGridData;
    dataGridNavigationFeature: Table_DataGridNavigation;
    dataGridRowHeightFeature: Table_DataGridRowHeight;
    dataGridSelectionFeature: Table_DataGridSelection;
  }

  interface Column_FeatureMap<
    in out TFeatures extends TableFeatures,
    in out TData extends RowData,
  > {
    dataGridCellEditingFeature: Column_DataGridCellEditing;
    dataGridColumnOrderingFeature: Column_DataGridColumnOrdering;
  }

  interface Cell_FeatureMap {
    dataGridCellEditingFeature: Cell_DataGridCellEditing;
    dataGridDataFeature: Cell_DataGridData;
  }
}

export const dataGridFeatures = tableFeatures({
  cellSelectionFeature,
  columnMeta: metaHelper<DataGridColumnMeta>(),
  columnOrderingFeature,
  columnPinningFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  dataGridCellEditingFeature,
  dataGridClipboardFeature,
  dataGridColumnOrderingFeature,
  dataGridDataFeature,
  dataGridNavigationFeature,
  dataGridRowHeightFeature,
  dataGridSelectionFeature,
  rowSelectionFeature,
  rowSortingFeature,
});

export type DataGridFeatures = typeof dataGridFeatures;
