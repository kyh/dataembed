"use client";

import { DataGrid } from "@repo/datagrid/components/data-grid/data-grid";
import { DataGridActionBar } from "@repo/datagrid/components/data-grid/data-grid-action-bar";
import { DataGridRowHeightMenu } from "@repo/datagrid/components/data-grid/data-grid-row-height-menu";
import { DataGridViewMenu } from "@repo/datagrid/components/data-grid/data-grid-view-menu";
import { useElementHeight } from "@repo/datagrid/hooks/use-element-height";
import type { ViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";
import { ActionBarItem } from "@repo/ui/components/action-bar";
import { Icon } from "@repo/ui/components/icon";
import { hasContent } from "@repo/ui/lib/has-content";
import { InfoIcon, Trash2Icon } from "lucide-react";

export const TableView = ({ Header, RecordGrid, notice, object }: ViewTypeProps) => {
  const { height, ref } = useElementHeight();

  return (
    <RecordGrid>
      {({ grid, count, exportMenu, rowHeightMarker, recordActions, runAction }) => {
        const rowAdd = grid.table.getRowAddStatus();

        return (
          <>
            <Header
              add={
                rowAdd.kind === "unavailable"
                  ? undefined
                  : {
                      onClick: () => {
                        void grid.table.addRow();
                      },
                      pending: rowAdd.kind === "adding",
                    }
              }
              count={count}
            >
              <DataGridRowHeightMenu table={grid.table} />
              {rowHeightMarker}
              <DataGridViewMenu table={grid.table} />
              {exportMenu}
            </Header>
            {hasContent(notice) ? (
              <output className="mx-4 mb-2 flex items-start gap-2 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
                <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1">{notice}</span>
              </output>
            ) : null}
            <div ref={ref} className="min-h-0 flex-1">
              <DataGrid {...grid} bleed height={height} />
              <DataGridActionBar table={grid.table}>
                {(rowIds) => (
                  <>
                    {recordActions.map((action) => (
                      <ActionBarItem
                        key={`${action.pluginId}:${action.id}`}
                        onClick={() => {
                          runAction(action, rowIds);
                        }}
                      >
                        <Icon name={action.icon} />
                        {action.title}
                      </ActionBarItem>
                    ))}
                    {object.writeAccess.delete.allowed ? (
                      <ActionBarItem
                        className="text-destructive"
                        onClick={() => {
                          void grid.table.deleteRows([...rowIds]);
                        }}
                      >
                        <Trash2Icon />
                        Delete
                      </ActionBarItem>
                    ) : null}
                  </>
                )}
              </DataGridActionBar>
            </div>
          </>
        );
      }}
    </RecordGrid>
  );
};
