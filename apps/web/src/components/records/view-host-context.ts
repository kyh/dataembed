"use client";

import type { PluginActionSummary } from "@repo/contract/action/action-schema";
import type { FilterCondition } from "@repo/contract/filter/filter-schema";
import type { HostViewTypeProps } from "@repo/plugin-sdk/contributions/view-types";
import { createContext, use } from "react";
import type { ReactNode } from "react";

import type { ActionRunner } from "#/plugin-host/action-runner.tsx";

import type { ViewHeaderProps } from "./view-header.tsx";
import type { ViewToolbarProps } from "./view-toolbar.tsx";

export interface ViewHostValue {
  clearSearch: () => void;
  actions: PluginActionSummary[];
  onFilterAdd: (condition: FilterCondition) => void;
  header: Omit<ViewHeaderProps, "add" | "children" | "count" | "views">;
  props: HostViewTypeProps;
  runAction: ActionRunner["run"];
  toolbar: Omit<ViewToolbarProps, "children">;
  /** The object's views as tabs, under the page header. */
  views: ReactNode;
}

export const ViewHostContext = createContext<ViewHostValue | null>(null);

export const useViewHost = () => {
  const host = use(ViewHostContext);

  if (!host) {
    throw new Error("useViewHost() renders only inside an object page's ViewHost.");
  }

  return host;
};
