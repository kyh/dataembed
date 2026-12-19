import { DASHBOARD_RULES, uiSpecExamplesOf } from "@repo/contract/plugin/ui-spec-examples";
import { isWorkspacePluginId } from "@repo/contract/plugin/workspace-plugin-schema";

import { os, requireWorkspace } from "../orpc.ts";
import { getPlugin, listPlugins, setPluginEnabled, updatePluginSettings } from "./plugins.ts";
import {
  createWorkspacePlugin,
  deleteWorkspacePlugin,
  getWorkspacePlugin,
  installWorkspacePlugin,
  listWorkspacePlugins,
  previewWorkspacePlugin,
  resetWorkspacePlugin,
  saveWorkspacePluginForEveryone,
  updateWorkspacePlugin,
  WORKSPACE_PLUGIN_MANIFEST_JSON_SCHEMA,
} from "./workspace-plugins.ts";

const plugins = os.plugins.use(requireWorkspace);

export const pluginRouter = {
  create: plugins.create.handler(
    async ({ context, input }) => await createWorkspacePlugin(context.workspace, input),
  ),
  delete: plugins.delete.handler(
    async ({ context, input }) => await deleteWorkspacePlugin(context.workspace, input),
  ),
  get: plugins.get.handler(async ({ context, input }) => ({
    plugin: isWorkspacePluginId(input.pluginId)
      ? await getWorkspacePlugin(context.workspace, input.pluginId)
      : await getPlugin(context.workspace, input.pluginId),
  })),
  list: plugins.list.handler(async ({ context }) => {
    const [bundled, workspace] = await Promise.all([
      listPlugins(context.workspace),
      listWorkspacePlugins(context.workspace),
    ]);

    return { plugins: [...bundled, ...workspace] };
  }),
  install: plugins.install.handler(
    async ({ context, input }) => await installWorkspacePlugin(context.workspace, input),
  ),
  manifestSchema: plugins.manifestSchema.handler(() => ({
    dashboardRules: [...DASHBOARD_RULES],
    examples: uiSpecExamplesOf(),
    schema: WORKSPACE_PLUGIN_MANIFEST_JSON_SCHEMA,
  })),
  preview: plugins.preview.handler(
    async ({ context, input }) => await previewWorkspacePlugin(context.workspace, input),
  ),
  reset: plugins.reset.handler(
    async ({ context, input }) => await resetWorkspacePlugin(context.workspace, input),
  ),
  saveForEveryone: plugins.saveForEveryone.handler(
    async ({ context, input }) => await saveWorkspacePluginForEveryone(context.workspace, input),
  ),
  setEnabled: plugins.setEnabled.handler(async ({ context, input }) => ({
    plugin: await setPluginEnabled(context.workspace, input),
  })),
  update: plugins.update.handler(
    async ({ context, input }) => await updateWorkspacePlugin(context.workspace, input),
  ),
  updateSettings: plugins.updateSettings.handler(async ({ context, input }) => ({
    plugin: await updatePluginSettings(context.workspace, input),
  })),
};
