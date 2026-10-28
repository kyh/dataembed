/**
 * Plugins: browsing, running and configuring them. The runtime (`plugins/runtime.ts`) checks the
 * scopes again for in-process callers.
 */
import { os, requireWorkspace } from "../orpc";
import {
  getPluginInfo,
  listPluginActions,
  listPlugins,
  runPluginAction,
  setPluginEnabled,
  setPluginSecrets,
  updatePluginSettings,
} from "../plugins/runtime";

const plugins = os.plugins.use(requireWorkspace);

export const pluginsRouter = {
  get: plugins.get.handler(async ({ context, input }) => ({
    plugin: await getPluginInfo(context.workspace, input.pluginId),
  })),
  list: plugins.list.handler(async ({ context }) => ({
    plugins: await listPlugins(context.workspace),
  })),
  listActions: plugins.listActions.handler(async ({ context, input }) => ({
    actions: await listPluginActions(context.workspace, input),
  })),
  runAction: plugins.runAction.handler(({ context, input }) =>
    runPluginAction(context.workspace, input),
  ),
  setEnabled: plugins.setEnabled.handler(async ({ context, input }) => ({
    plugin: await setPluginEnabled(context.workspace, input),
  })),
  setSecrets: plugins.setSecrets.handler(async ({ context, input }) => ({
    plugin: await setPluginSecrets(context.workspace, input),
  })),
  updateSettings: plugins.updateSettings.handler(async ({ context, input }) => ({
    plugin: await updatePluginSettings(context.workspace, input),
  })),
};
