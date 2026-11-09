"use client";

import { createContext, use } from "react";
import type { ReactNode } from "react";
import { RotateCcwIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import type { BundledPluginInfo } from "@repo/contract/plugin/plugin-schema";
import type { DataGridFilterMenuProps } from "@repo/datagrid/components/data-grid/data-grid-filter-menu";
import { DataGridFilterMenu } from "@repo/datagrid/components/data-grid/data-grid-filter-menu";
import type { DataGridSortMenuProps } from "@repo/datagrid/components/data-grid/data-grid-sort-menu";
import { DataGridSortMenu } from "@repo/datagrid/components/data-grid/data-grid-sort-menu";
import { JustMeChip } from "@/components/layout/customized-chip";
import { PluginSetupNotice } from "@/components/plugins/plugin-setup-notice";

import { ActiveJobs } from "./active-jobs";
import { SearchBox } from "./search-box";
import type { ViewCustomization } from "./use-view-customization";
import { useViewFrame } from "./view-frame";

export interface ViewToolbarProps {
  children?: ReactNode;
  customization: ViewCustomization;
  /** Unfinished conditions included. */
  filter: FilterGroup;
  filterFields: DataGridFilterMenuProps["fields"];
  onFilterChange: (filter: FilterGroup) => void;
  onSearch: (text: string) => void;
  onSortsChange: (sorts: SortItem[]) => void;
  searchPlaceholder: string;
  searchResetKey: number;
  setupPlugins: BundledPluginInfo[];
  sortFields: DataGridSortMenuProps["fields"];
  sorts: SortItem[];
}

/** Beside a control whose part of the view is the viewer's own; it resets that part. */
export const YoursMarker = ({ onReset, part }: { onReset: () => void; part: string }) => (
  <Tooltip>
    <TooltipTrigger
      render={<Button variant="ghost" size="xs" onClick={onReset} />}
      aria-label={`Reset the ${part} to everyone's`}
      className="text-muted-foreground"
    >
      Yours
      <RotateCcwIcon />
    </TooltipTrigger>
    <TooltipContent>Only you see this {part}. Click for everyone&apos;s.</TooltipContent>
  </Tooltip>
);

const CustomizationContext = createContext<ViewCustomization | null>(null);

/** For a control a view type adds; `path` is a layer path, e.g. `rowHeight`. */
export const YoursPart = ({ part, path }: { part: string; path: string }) => {
  const customization = use(CustomizationContext);
  if (!customization?.mine.includes(path)) {
    return null;
  }
  return <YoursMarker part={part} onReset={() => customization.reset([path])} />;
};

const ObjectJobs = () => <ActiveJobs object={useViewFrame().props.object.id} />;

export const ViewToolbar = ({
  children,
  customization,
  filter,
  filterFields,
  onFilterChange,
  onSearch,
  onSortsChange,
  searchPlaceholder,
  searchResetKey,
  setupPlugins,
  sortFields,
  sorts,
}: ViewToolbarProps) => {
  const { mine, reset, saveForEveryone } = customization;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-4 py-2">
      <SearchBox key={searchResetKey} placeholder={searchPlaceholder} onChange={onSearch} />
      <DataGridFilterMenu fields={filterFields} value={filter} onChange={onFilterChange} />
      {mine.includes("filter") ? (
        <YoursMarker part="filter" onReset={() => reset(["filter"])} />
      ) : null}
      <DataGridSortMenu fields={sortFields} value={sorts} onChange={onSortsChange} />
      {mine.includes("sorts") ? <YoursMarker part="sort" onReset={() => reset(["sorts"])} /> : null}
      <CustomizationContext value={customization}>{children}</CustomizationContext>
      <div className="ms-auto flex items-center gap-2">
        <ObjectJobs />
        <PluginSetupNotice plugins={setupPlugins} />
        {mine.length > 0 ? (
          <JustMeChip onReset={() => reset()} onSaveForEveryone={saveForEveryone} />
        ) : null}
      </div>
    </div>
  );
};
