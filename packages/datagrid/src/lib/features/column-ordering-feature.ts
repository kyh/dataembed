import { assignPrototypeAPIs } from "@tanstack/react-table";
import type { TableFeature } from "@tanstack/react-table";

import type { DataGridColumn } from "./data-grid-table.ts";

export interface ColumnDef_DataGridColumnOrdering {
  /** Set to `false` to keep a column out of keyboard reordering. */
  enableOrdering?: boolean;
}

export interface Column_DataGridColumnOrdering {
  getCanOrder: () => boolean;
}

export const dataGridColumnOrderingFeature: TableFeature = {
  assignColumnPrototype: (prototype, table) => {
    assignPrototypeAPIs("dataGridColumnOrderingFeature", prototype, table, {
      column_getCanOrder: {
        fn: (column: DataGridColumn) => column.columnDef.enableOrdering !== false,
      },
    });
  },
};
