/**
 * Plugins: browsing needs any principal, running them `plugins:run`, configuring them a signed-in
 * person. The runtime (`plugins/runtime.ts`) checks the same rules for in-process callers.
 */
import { os, requireWorkspace } from "../orpc";
import {
  callPluginMethod,
  getPluginInfo,
  listPluginActions,
  listPlugins,
  runPluginAction,
  setPluginEnabled,
  updatePluginSettings,
} from "../plugins/runtime";

const anyPrincipal = os.plugins.use(requireWorkspace("any"));
const runner = os.plugins.use(requireWorkspace("plugins:run"));
const person = os.plugins.use(requireWorkspace("session"));

export const pluginsRouter = {
  call: runner.call.handler(({ context, input }) => callPluginMethod(context.workspace, input)),
  get: anyPrincipal.get.handler(async ({ context, input }) => ({
    plugin: await getPluginInfo(context.workspace, input.pluginId),
  })),
  list: anyPrincipal.list.handler(async ({ context }) => ({
    plugins: await listPlugins(context.workspace),
  })),
  listActions: anyPrincipal.listActions.handler(async ({ context, input }) => ({
    actions: await listPluginActions(context.workspace, input),
  })),
  runAction: runner.runAction.handler(({ context, input }) =>
    runPluginAction(context.workspace, input),
  ),
  setEnabled: person.setEnabled.handler(async ({ context, input }) => ({
    plugin: await setPluginEnabled(context.workspace, input),
  })),
  updateSettings: person.updateSettings.handler(async ({ context, input }) => ({
    plugin: await updatePluginSettings(context.workspace, input),
  })),
};
