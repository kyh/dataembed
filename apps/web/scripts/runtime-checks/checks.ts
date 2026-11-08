/** Every runtime check, in order. */
import { commandMenu } from "./command-menu";
import { copilotTurnedOff } from "./copilot";
import { dataSources } from "./data-sources";
import {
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
import { board, groupByAndPlugin, newViewAndOrder } from "./views";
import { consoleIconsHydration, mobile } from "./whole-app";

export const CHECKS: readonly Check[] = [
  pluginsPage,
  workspaceInstructions,
  commandMenu,
  board,
  groupByAndPlugin,
  newViewAndOrder,
  fieldEditor,
  recordPage,
  homeAndSidebar,
  editModeAcrossPages,
  copilotTurnedOff,
  dataSources,
  openViewTakesChanges,
  openBoardTakesChanges,
  partTypedDate,
  multiSelectWithRemovedOption,
  relatedInViewersZone,
  exactNumbers,
  mobile,
  consoleIconsHydration,
];
