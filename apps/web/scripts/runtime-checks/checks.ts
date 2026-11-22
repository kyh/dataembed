import { commandMenu } from "./command-menu";
import { ai } from "./copilot";
import { dataSources } from "./data-sources";
import {
  connectedNumbers,
  exactNumbers,
  fieldEditor,
  multiSelectWithRemovedOption,
  partTypedDate,
  relatedInViewersZone,
} from "./fields";
import type { Check } from "./harness";
import { editModeAcrossPages, homeAndSidebar, recordPage } from "./layouts";
import { openBoardTakesChanges, openViewTakesChanges } from "./open-pages";
import { pluginsPage, workspaceInstructions } from "./plugins";
import { chartViews, csvImport, recordSheet } from "./records";
import { sqlConsole } from "./sql";
import { publicViewLink } from "./view-links";
import { board, groupByAndPlugin, newViewAndOrder, viewLayers } from "./views";
import { waitlist } from "./waitlist";
import { consoleIconsHydration, mobile } from "./whole-app";
import { pluginFrame, workspacePlugins } from "./workspace-plugins";

export const CHECKS: readonly Check[] = [
  pluginsPage,
  workspaceInstructions,
  commandMenu,
  board,
  groupByAndPlugin,
  newViewAndOrder,
  viewLayers,
  workspacePlugins,
  pluginFrame,
  sqlConsole,
  csvImport,
  recordSheet,
  chartViews,
  fieldEditor,
  recordPage,
  homeAndSidebar,
  editModeAcrossPages,
  ai,
  dataSources,
  waitlist,
  openViewTakesChanges,
  openBoardTakesChanges,
  partTypedDate,
  multiSelectWithRemovedOption,
  relatedInViewersZone,
  exactNumbers,
  connectedNumbers,
  mobile,
  consoleIconsHydration,
  publicViewLink,
];
