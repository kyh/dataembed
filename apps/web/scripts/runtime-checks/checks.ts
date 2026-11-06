/** Every runtime check, in order. */
import { commandMenu } from "./command-menu";
import { evidenceAndCopilot } from "./copilot";
import { dataSources } from "./data-sources";
import { fieldEditor } from "./fields";
import type { Check } from "./harness";
import { conflict, homeAndSidebar, recordPage } from "./layouts";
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
  evidenceAndCopilot,
  dataSources,
  mobile,
  consoleIconsHydration,
];
