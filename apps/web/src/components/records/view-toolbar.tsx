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
  /** The viewer's own parts of the view, and how to reset or share them. */
  customization: ViewCustomization;
  /** The view's filter as drafted (unfinished conditions included). */
  filter: FilterGroup;
  filterFields: DataGridFilterMenuProps["fields"];
  onFilterChange: (filter: FilterGroup) => void;
  onSearch: (text: string) => void;
  onSortsChange: (sorts: SortItem[]) => void;
  searchPlaceholder: string;
  /** Bumped to clear the search box. */
  searchResetKey: number;
  /** Plugins the object's fields need that lack their setup. */
  setupPlugins: BundledPluginInfo[];
  sortFields: DataGridSortMenuProps["fields"];
  sorts: SortItem[];
}

/** "Yours" beside a control whose part of the view is the viewer's own: it resets that part. */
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

/** The customization of the view whose toolbar a view type's controls render in. */
const CustomizationContext = createContext<ViewCustomization | null>(null);

/**
 * `YoursMarker` for a control a view type adds to the toolbar (its `children`): shown while the
 * part at `path` (a layer path, e.g. `rowHeight`) is the viewer's own.
 */
export const YoursPart = ({ part, path }: { part: string; path: string }) => {
  const customization = use(CustomizationContext);
  if (!customization?.mine.includes(path)) {
    return null;
  }
  return <YoursMarker part={part} onReset={() => customization.reset([path])} />;
};

/** The jobs at work on the page's object. */
const ObjectJobs = () => <ActiveJobs object={useViewFrame().props.object.id} />;

/**
 * The row under a view's header: search, filter and sort (every view type's), each marked
 * "Yours" while the viewer's own, then what the view type adds (`children`, which mark theirs
 * with `YoursPart`), the jobs at work on the object, the plugins that need setting up, and the
 * Just-me chip while the viewer changed the view for themselves.
 */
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
