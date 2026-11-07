/** Every runtime check, in order. */
import { commandMenu } from "./command-menu";
import { copilotWhileEveIsDown, evidenceAndCopilot } from "./copilot";
import { dataSources } from "./data-sources";
import {
  exactNumbers,
  fieldEditor,
  multiSelectWithRemovedOption,
  partTypedDate,
  relatedInViewersZone,
  saveOutlivesPage,
} from "./fields";
import type { Check } from "./harness";
import {
  cancelledConflict,
  conflict,
  editModeAcrossPages,
  homeAndSidebar,
  recordPage,
} from "./layouts";
import { openBoardTakesChanges, openViewTakesChanges, recordFollowsRun } from "./open-pages";
import { pluginsPage, workspaceInstructions } from "./plugins";
import { board, groupByAndPlugin, personalViewsAndOrder } from "./views";
import { consoleIconsHydration, mobile } from "./whole-app";

export const CHECKS: readonly Check[] = [
  pluginsPage,
  workspaceInstructions,
  commandMenu,
  board,
  groupByAndPlugin,
  personalViewsAndOrder,
  fieldEditor,
  recordPage,
  homeAndSidebar,
  conflict,
  editModeAcrossPages,
  cancelledConflict,
  evidenceAndCopilot,
  copilotWhileEveIsDown,
  dataSources,
  openViewTakesChanges,
  openBoardTakesChanges,
  recordFollowsRun,
  partTypedDate,
  multiSelectWithRemovedOption,
  relatedInViewersZone,
  exactNumbers,
  saveOutlivesPage,
  mobile,
  consoleIconsHydration,
];
