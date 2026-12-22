import type { RowHeight } from "@repo/contract/view/view-schema";
import { assignTableAPIs, makeStateUpdater, setStateSlice } from "@tanstack/react-table";
import type { OnChangeFn, TableFeature, Updater } from "@tanstack/react-table";

import { ROW_HEIGHTS } from "../data-grid-layout.ts";
import { asDataGrid } from "./data-grid-table.ts";

const DEFAULT_ROW_HEIGHT: RowHeight = "short";

export interface TableState_DataGridRowHeight {
  rowHeight: RowHeight;
}

export interface TableOptions_DataGridRowHeight {
  onRowHeightChange?: OnChangeFn<RowHeight>;
}

export interface Table_DataGridRowHeight {
  getRowSize: () => number;
  setRowHeight: (updater: Updater<RowHeight>) => void;
}

export const dataGridRowHeightFeature: TableFeature = {
  constructTableAPIs: (table) => {
    const instance = asDataGrid(table);
    assignTableAPIs("dataGridRowHeightFeature", table, {
      table_getRowSize: { fn: () => ROW_HEIGHTS[instance.atoms.rowHeight.get()].size },
      table_setRowHeight: {
        fn: (updater: Updater<RowHeight>) => {
          setStateSlice(instance, "rowHeight", updater);
        },
      },
    });
  },
  getDefaultTableOptions: (table) => {
    const options: TableOptions_DataGridRowHeight = {
      onRowHeightChange: makeStateUpdater("rowHeight", table),
    };

    return options;
  },
  getInitialState: (initialState) => ({ rowHeight: DEFAULT_ROW_HEIGHT, ...initialState }),
};
