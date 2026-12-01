"use client";

import type { FilterGroup, SortItem } from "@repo/contract/filter/filter-schema";
import type { DataGridFilterMenuProps } from "@repo/datagrid/components/data-grid/data-grid-filter-menu";
import { DataGridFilterMenu } from "@repo/datagrid/components/data-grid/data-grid-filter-menu";
import type { DataGridSortMenuProps } from "@repo/datagrid/components/data-grid/data-grid-sort-menu";
import { DataGridSortMenu } from "@repo/datagrid/components/data-grid/data-grid-sort-menu";
import { Button } from "@repo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { RotateCcwIcon } from "lucide-react";
import type { ReactNode } from "react";

import { AutomateObjectButton } from "#/components/automations/automate-object-button.tsx";
import { JustMeChip } from "#/components/layout/just-me-chip.tsx";
import { PluginSetupNotice } from "#/plugin-host/plugin-setup-notice.tsx";
import type { PluginNeedingSetup } from "#/plugin-host/plugins-needing-setup.ts";

import { ActiveJobs } from "./active-jobs.tsx";
import { SearchBox } from "./search-box.tsx";
import type { ViewCustomization } from "./use-view-customization.ts";
import type { ViewSaveStatus } from "./view-edits.ts";
import { useViewHost } from "./view-host-context.ts";

export interface ViewToolbarProps {
  /** In the filter menu, above its conditions: Ask AI. */
  assist?: ReactNode;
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
  /** A reset or a save for everyone is on its way: the chip offers neither meanwhile. */
  pending: boolean;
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
  pending,
  status,
}: ViewSaveChipProps) => {
  switch (status.kind) {
    case "saved":
    case "pending": {
      return mine.length > 0 ? (
        <JustMeChip onReset={onReset} onSaveForEveryone={onSaveForEveryone} pending={pending} />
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

const ObjectJobs = () => <ActiveJobs object={useViewHost().props.object} />;

const ObjectAutomate = () => <AutomateObjectButton object={useViewHost().props.object.slug} />;

export const ViewToolbar = ({
  assist,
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
  const { mine, pending, reset, saveForEveryone } = customization;

  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 md:flex-nowrap">
      <SearchBox placeholder={searchPlaceholder} value={search} onChange={onSearch} />
      <DataGridFilterMenu
        assist={assist}
        fields={filterFields}
        value={filter}
        onChange={onFilterChange}
      />
      {mine.includes("filter") ? (
        <YoursMarker
          part="filter"
          onReset={() => {
            reset(["filter"]);
          }}
        />
      ) : null}
      <DataGridSortMenu fields={sortFields} value={sorts} onChange={onSortsChange} />
      {mine.includes("sorts") ? (
        <YoursMarker
          part="sort"
          onReset={() => {
            reset(["sorts"]);
          }}
        />
      ) : null}
      {children}
      <div className="ms-auto flex items-center gap-2">
        <ObjectJobs />
        <ObjectAutomate />
        <PluginSetupNotice plugins={setupPlugins} />
        <ViewSaveChip
          mine={mine}
          pending={pending}
          status={saveStatus}
          onDiscard={onDiscardChanges}
          onReset={() => {
            reset();
          }}
          onRetry={onRetrySave}
          onSaveForEveryone={saveForEveryone}
        />
      </div>
    </div>
  );
};
