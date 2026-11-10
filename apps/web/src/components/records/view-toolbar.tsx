"use client";

import { createContext, use } from "react";
import type { ReactNode } from "react";
import { RotateCcwIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";

import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import type { DataGridFilterMenuProps } from "@repo/datagrid/components/data-grid/data-grid-filter-menu";
import { DataGridFilterMenu } from "@repo/datagrid/components/data-grid/data-grid-filter-menu";
import type { DataGridSortMenuProps } from "@repo/datagrid/components/data-grid/data-grid-sort-menu";
import { DataGridSortMenu } from "@repo/datagrid/components/data-grid/data-grid-sort-menu";
import { JustMeChip } from "@/components/layout/customized-chip";
import { PluginSetupNotice } from "@/components/plugins/plugin-setup-notice";
import type { PluginNeedingSetup } from "@/components/plugins/plugins-needing-setup";

import { ActiveJobs } from "./active-jobs";
import { SearchBox } from "./search-box";
import type { ViewCustomization } from "./use-view-customization";
import type { ViewSaveStatus } from "./use-view-layer";
import { useViewFrame } from "./view-frame";

export interface ViewToolbarProps {
  children?: ReactNode;
  customization: ViewCustomization;
  /** Unfinished conditions included. */
  filter: FilterGroup;
  filterFields: DataGridFilterMenuProps["fields"];
  onDiscardChanges: () => void;
  onFilterChange: (filter: FilterGroup) => void;
  onRetrySave: () => void;
  onSearch: (text: string) => void;
  onSortsChange: (sorts: SortItem[]) => void;
  saveStatus: ViewSaveStatus;
  /** What the list is searched by: the box shows it, so a remount never empties it. */
  search: string;
  searchPlaceholder: string;
  setupPlugins: PluginNeedingSetup[];
  sortFields: DataGridSortMenuProps["fields"];
  sorts: SortItem[];
}

interface ViewSaveChipProps {
  mine: readonly string[];
  onDiscard: () => void;
  onReset: () => void;
  onRetry: () => void;
  onSaveForEveryone?: () => void;
  status: ViewSaveStatus;
}

const NotSaved = ({ children, reason }: { children: ReactNode; reason: string | null }) => (
  <output className="inline-flex items-center gap-1 rounded-full border border-destructive/40 bg-destructive/5 px-2.5 py-0.5 text-xs text-destructive">
    {reason === null ? (
      "Not saved"
    ) : (
      <Tooltip>
        <TooltipTrigger render={<span />} aria-label={`Not saved: ${reason}`}>
          Not saved
        </TooltipTrigger>
        <TooltipContent>{reason}</TooltipContent>
      </Tooltip>
    )}
    <span aria-hidden="true">·</span>
    {children}
  </output>
);

/** The draft's state against what the view stores, in the Just-me chip's place. */
export const ViewSaveChip = ({
  mine,
  onDiscard,
  onReset,
  onRetry,
  onSaveForEveryone,
  status,
}: ViewSaveChipProps) => {
  switch (status.kind) {
    case "saved":
    case "pending": {
      return mine.length > 0 ? (
        <JustMeChip onReset={onReset} onSaveForEveryone={onSaveForEveryone} />
      ) : null;
    }
    case "failed": {
      return (
        <NotSaved reason={status.reason}>
          <Button
            variant="link"
            size="xs"
            className="h-auto p-0 text-destructive"
            onClick={onRetry}
          >
            Retry
          </Button>
          <span aria-hidden="true">·</span>
          <Button
            variant="link"
            size="xs"
            className="h-auto p-0 text-destructive"
            onClick={onDiscard}
          >
            Discard
          </Button>
        </NotSaved>
      );
    }
    case "retrying": {
      return <NotSaved reason={null}>Saving…</NotSaved>;
    }
    default: {
      return status satisfies never;
    }
  }
};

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
  onDiscardChanges,
  onFilterChange,
  onRetrySave,
  onSearch,
  onSortsChange,
  saveStatus,
  search,
  searchPlaceholder,
  setupPlugins,
  sortFields,
  sorts,
}: ViewToolbarProps) => {
  const { mine, reset, saveForEveryone } = customization;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-4 py-2">
      <SearchBox placeholder={searchPlaceholder} value={search} onChange={onSearch} />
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
        <ViewSaveChip
          mine={mine}
          status={saveStatus}
          onDiscard={onDiscardChanges}
          onReset={() => reset()}
          onRetry={onRetrySave}
          onSaveForEveryone={saveForEveryone}
        />
      </div>
    </div>
  );
};
