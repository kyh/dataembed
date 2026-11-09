/**
 * Plugins: browsing, running and configuring the bundled ones, and making the workspace's own
 * (`plugins/workspace-plugins.ts`). The runtime (`plugins/runtime.ts`) checks the scopes again
 * for in-process callers.
 */
import { isWorkspacePluginId } from "@repo/contract/plugin/workspace-plugin-schema";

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
import {
  createWorkspacePlugin,
  deleteWorkspacePlugin,
  getWorkspacePlugin,
  listWorkspacePlugins,
  resetWorkspacePlugin,
  saveWorkspacePluginForEveryone,
  updateWorkspacePlugin,
  WORKSPACE_PLUGIN_MANIFEST_JSON_SCHEMA,
} from "../plugins/workspace-plugins";

const plugins = os.plugins.use(requireWorkspace);

export const pluginsRouter = {
  create: plugins.create.handler(({ context, input }) =>
    createWorkspacePlugin(context.workspace, input),
  ),
  delete: plugins.delete.handler(({ context, input }) =>
    deleteWorkspacePlugin(context.workspace, input),
  ),
  get: plugins.get.handler(async ({ context, input }) => ({
    plugin: isWorkspacePluginId(input.pluginId)
      ? await getWorkspacePlugin(context.workspace, input.pluginId)
      : await getPluginInfo(context.workspace, input.pluginId),
  })),
  list: plugins.list.handler(async ({ context }) => {
    const [bundled, workspace] = await Promise.all([
      listPlugins(context.workspace),
      listWorkspacePlugins(context.workspace),
    ]);
    return { plugins: [...bundled, ...workspace] };
  }),
  listActions: plugins.listActions.handler(async ({ context, input }) => ({
    actions: await listPluginActions(context.workspace, input),
  })),
  manifestSchema: plugins.manifestSchema.handler(() => ({
    schema: WORKSPACE_PLUGIN_MANIFEST_JSON_SCHEMA,
  })),
  reset: plugins.reset.handler(({ context, input }) =>
    resetWorkspacePlugin(context.workspace, input),
  ),
  runAction: plugins.runAction.handler(({ context, input }) =>
    runPluginAction(context.workspace, input),
  ),
  saveForEveryone: plugins.saveForEveryone.handler(({ context, input }) =>
    saveWorkspacePluginForEveryone(context.workspace, input),
  ),
  setEnabled: plugins.setEnabled.handler(async ({ context, input }) => ({
    plugin: await setPluginEnabled(context.workspace, input),
  })),
  setSecrets: plugins.setSecrets.handler(async ({ context, input }) => ({
    plugin: await setPluginSecrets(context.workspace, input),
  })),
  update: plugins.update.handler(({ context, input }) =>
    updateWorkspacePlugin(context.workspace, input),
  ),
  updateSettings: plugins.updateSettings.handler(async ({ context, input }) => ({
    plugin: await updatePluginSettings(context.workspace, input),
  })),
};
