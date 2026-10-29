"use client";

import Link from "next/link";
import { useSuspenseQuery } from "@tanstack/react-query";
import { ChevronLeftIcon, TriangleAlertIcon } from "lucide-react";
import { Badge } from "@repo/ui/components/badge";

import type { ActionTargetKind, PluginInfo } from "@repo/contract/plugin/plugin-schema";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { AppIcon } from "@/components/app/app-icon";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { SettingsPanel, SettingsSection } from "@/components/settings/settings-nav";
import { useMayCall } from "@/hooks/use-may-call";
import { aiSetupMessageFor, pointsToAiSettings } from "@/lib/ai-setup-copy";
import { orpc } from "@/orpc/client";
import { getPluginApp } from "@/plugins/registry";

import { CATEGORY_LABELS, PluginStatusBadge } from "./plugin-badges";
import { PluginEnabledSwitch } from "./plugin-list";
import { usePluginToggle } from "./plugin-mutations";
import { PluginSecrets } from "./plugin-secrets";
import { PluginSettingsForm } from "./plugin-settings-form";

const TARGET_LABELS: Record<ActionTargetKind, string> = {
  attribute: "Field menu",
  object: "Object toolbar",
  records: "Selected records",
  workspace: "Workspace",
};

/** What the plugin contributes: its actions (and where they appear) and its field types. */
const PluginContributions = ({ plugin }: { plugin: PluginInfo }) => {
  if (plugin.actions.length === 0 && plugin.fieldTypes.length === 0) {
    return null;
  }
  return (
    <SettingsPanel
      title="What it adds"
      description="Actions appear in the grid, in the copilot and to external agents over MCP and the API."
    >
      <ul className="flex flex-col divide-y">
        {plugin.actions.map((action) => (
          <li key={action.id} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
            <AppIcon name={action.icon} className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{action.title}</span>
                <Badge variant="secondary">{TARGET_LABELS[action.target]}</Badge>
                {action.destructive ? <Badge variant="destructive">Asks first</Badge> : null}
              </div>
              <p className="text-sm text-muted-foreground">{action.description}</p>
            </div>
          </li>
        ))}
        {plugin.fieldTypes.map((fieldType) => (
          <li key={fieldType.type} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
            <AppIcon
              name={fieldType.icon}
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{fieldType.label} field</span>
                <Badge variant="secondary">Field type</Badge>
              </div>
              <p className="text-sm text-muted-foreground">{fieldType.description}</p>
            </div>
          </li>
        ))}
      </ul>
    </SettingsPanel>
  );
};

const BackLink = ({ workspace }: { workspace: string }) => (
  <Link
    href={settingsHref(workspace, "plugins")}
    className="flex w-fit items-center gap-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:underline"
  >
    <ChevronLeftIcon className="size-4" aria-hidden="true" />
    Plugins
  </Link>
);

/** A plugin's page: switch, readiness, its own panel, settings, secrets and what it adds. */
export const PluginDetail = ({ pluginId }: { pluginId: string }) => {
  const workspace = useWorkspaceSlug();
  const { plugin } = useSuspenseQuery(orpc.plugins.get.queryOptions({ input: { pluginId } })).data;
  const mayToggle = useMayCall(["plugins", "setEnabled"]);
  const mayChangeSettings = useMayCall(["plugins", "updateSettings"]);
  const maySetSecrets = useMayCall(["plugins", "setSecrets"]);
  const mayChangeAi = useMayCall(["ai", "updateSettings"]);
  const toggle = usePluginToggle(plugin);
  // The plugin's own panel, from its app module.
  const PluginPanel = getPluginApp(plugin.id)?.SettingsPanel;

  return (
    <>
      <div className="mx-auto w-full max-w-5xl px-4 pt-5 md:px-8">
        <BackLink workspace={workspace} />
      </div>
      <SettingsSection
        title={
          <span className="flex items-center gap-2">
            <AppIcon name={plugin.icon} className="size-5" />
            {plugin.name}
          </span>
        }
        description={plugin.description}
        actions={
          <label className="flex items-center gap-2 text-sm">
            {toggle.enabled ? "On" : "Off"}
            <PluginEnabledSwitch plugin={plugin} toggle={toggle} />
          </label>
        }
      >
        <div className="-mt-3 flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{CATEGORY_LABELS[plugin.category]}</Badge>
          <PluginStatusBadge enabled={toggle.enabled} plugin={plugin} />
        </div>
        {mayToggle ? null : (
          <AdminOnlyNote>
            Only workspace admins can turn this plugin on or off and change its settings.
          </AdminOnlyNote>
        )}
        {/* A plugin that's off needs nothing yet; its readiness shows once it's turned on. */}
        {toggle.enabled && plugin.status === "needs_configuration" ? (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
            <TriangleAlertIcon
              className="mt-0.5 size-4 shrink-0 text-amber-500"
              aria-hidden="true"
            />
            <span>
              {plugin.statusMessage === null
                ? "This plugin needs configuration before it can run."
                : aiSetupMessageFor(plugin.statusMessage, mayChangeAi)}{" "}
              {/* A plugin that needs the workspace's model: fixed in the AI settings. */}
              {mayChangeAi && pointsToAiSettings(plugin.statusMessage) ? (
                <Link
                  href={settingsHref(workspace, "ai")}
                  className="font-medium underline underline-offset-2"
                >
                  Open AI settings
                </Link>
              ) : null}
            </span>
          </div>
        ) : null}
        {PluginPanel ? <PluginPanel plugin={plugin} /> : null}
        {plugin.settings.length > 0 ? (
          <SettingsPanel title="Settings">
            <PluginSettingsForm
              key={JSON.stringify(plugin.settings)}
              plugin={plugin}
              readOnly={!mayChangeSettings}
            />
          </SettingsPanel>
        ) : null}
        {plugin.secrets.length > 0 ? (
          <SettingsPanel
            title="API keys"
            description="Stored encrypted and never shown again. A key set for the whole deployment is used when the workspace has none."
          >
            <PluginSecrets plugin={plugin} readOnly={!maySetSecrets} />
          </SettingsPanel>
        ) : null}
        <PluginContributions plugin={plugin} />
      </SettingsSection>
    </>
  );
};
