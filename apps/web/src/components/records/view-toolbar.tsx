"use client";

import type { ReactNode } from "react";

import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import type { PluginInfo, Run } from "@repo/contract/plugin/plugin-schema";
import type { DataGridFilterMenuProps } from "@repo/datagrid/components/data-grid/data-grid-filter-menu";
import { DataGridFilterMenu } from "@repo/datagrid/components/data-grid/data-grid-filter-menu";
import type { DataGridSortMenuProps } from "@repo/datagrid/components/data-grid/data-grid-sort-menu";
import { DataGridSortMenu } from "@repo/datagrid/components/data-grid/data-grid-sort-menu";
import { PluginSetupNotice } from "@/components/plugins/plugin-setup-notice";

import { ActiveRuns } from "./active-runs";
import { SearchBox } from "./search-box";

export interface ViewToolbarProps {
  children?: ReactNode;
  /** The view's filter as drafted (unfinished conditions included). */
  filter: FilterGroup;
  filterFields: DataGridFilterMenuProps["fields"];
  onFilterChange: (filter: FilterGroup) => void;
  onSearch: (text: string) => void;
  onSortsChange: (sorts: SortItem[]) => void;
  /** The object's plugin runs. */
  runs: readonly Run[];
  searchPlaceholder: string;
  /** Bumped to clear the search box. */
  searchResetKey: number;
  /** Plugins the object's fields need that lack their setup. */
  setupPlugins: PluginInfo[];
  sortFields: DataGridSortMenuProps["fields"];
  sorts: SortItem[];
}

/**
 * The row under a view's header: search, filter and sort (every view type's), then what the view
 * type adds (`children`), then the plugins that need setting up and the runs in progress.
 */
export const ViewToolbar = ({
  children,
  filter,
  filterFields,
  onFilterChange,
  onSearch,
  onSortsChange,
  runs,
  searchPlaceholder,
  searchResetKey,
  setupPlugins,
  sortFields,
  sorts,
}: ViewToolbarProps) => (
  <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-4 py-2">
    <SearchBox key={searchResetKey} placeholder={searchPlaceholder} onChange={onSearch} />
    <DataGridFilterMenu fields={filterFields} value={filter} onChange={onFilterChange} />
    <DataGridSortMenu fields={sortFields} value={sorts} onChange={onSortsChange} />
    {children}
    <div className="ms-auto flex items-center gap-2">
      <PluginSetupNotice plugins={setupPlugins} />
      <ActiveRuns runs={runs} />
    </div>
  </div>
);
