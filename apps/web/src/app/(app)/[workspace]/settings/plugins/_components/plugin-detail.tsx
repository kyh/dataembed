"use client";

import Link from "next/link";
import { useState } from "react";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { ChevronLeftIcon, TriangleAlertIcon } from "lucide-react";
import { Badge } from "@repo/ui/components/badge";
import { Icon } from "@repo/ui/components/icon";

import type { ActionTargetKind, BundledPluginInfo } from "@repo/contract/plugin/plugin-schema";
import { isNotReady } from "@repo/contract/plugin/plugin-schema";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { ErrorState } from "@/components/app/error-state";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { SettingsPanel, SettingsSection } from "@/components/settings/settings-nav";
import { parseObjectSchema } from "@/components/forms/json-schema";
import { JsonSchemaForm } from "@/components/forms/json-schema-form";
import { orpc } from "@/orpc/client";

import { BuiltInBadge, CATEGORY_LABELS, PluginStateBadge } from "./plugin-badges";
import { contributionLabel } from "./plugin-contributions";
import { PluginEnabledSwitch } from "./plugin-list";
import { useUpdatePluginSettings, usePluginToggle } from "./plugin-mutations";
import type { PluginToggle } from "./plugin-mutations";
import { PluginSecrets } from "./plugin-secrets";
import { WorkspacePluginPage } from "./workspace-plugin-detail";

const TARGET_LABELS: Record<ActionTargetKind, string> = {
  attribute: "Field menu",
  object: "Object toolbar",
  records: "Selected records",
  workspace: "Workspace",
};

/** What the plugin contributes: its actions (and where they appear), then everything else it adds. */
const PluginContributions = ({ plugin }: { plugin: BundledPluginInfo }) => {
  if (plugin.actions.length === 0 && plugin.contributions.length === 0) {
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
            <Icon name={action.icon} className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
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
        {plugin.contributions.map((contribution) => (
          <li
            key={`${contribution.kind}:${contribution.id}`}
            className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
          >
            <Icon
              name={contribution.icon}
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{contribution.title}</span>
                <Badge variant="secondary">{contributionLabel(contribution)}</Badge>
              </div>
              {contribution.description ? (
                <p className="text-sm text-muted-foreground">{contribution.description}</p>
              ) : null}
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

/** Whether a plugin has settings to show (one without them has an empty object schema). */
const hasSettings = (plugin: BundledPluginInfo) => {
  const { fields, unsupported } = parseObjectSchema(plugin.settings.schema);
  return fields.length > 0 || unsupported.length > 0;
};

/**
 * The plugin's settings, from its zod schema (as JSON Schema with its current values): read-only
 * for members. A cleared field resets to its default; only what changed is saved. Keyed by the
 * values, so the form starts afresh once the page has the saved ones.
 */
const PluginSettings = ({ plugin, readOnly }: { plugin: BundledPluginInfo; readOnly: boolean }) => {
  const workspace = useWorkspaceSlug();
  const update = useUpdatePluginSettings();
  return (
    <JsonSchemaForm
      key={JSON.stringify(plugin.settings.values)}
      schema={plugin.settings.schema}
      values={plugin.settings.values}
      readOnly={readOnly}
      blank="reset"
      submitLabel="Save"
      submitting={update.isPending}
      error={update.error?.message ?? null}
      onSubmit={(settings) => update.mutate({ pluginId: plugin.id, settings, workspace })}
    />
  );
};

/** On/off beside the title: a switch, or "Built-in · always on" for a core plugin. */
const PluginHeaderControl = ({
  plugin,
  toggle,
}: {
  plugin: BundledPluginInfo;
  toggle: PluginToggle;
}) =>
  plugin.tier === "core" ? (
    <span className="text-sm text-muted-foreground">Built-in · always on</span>
  ) : (
    <label className="flex items-center gap-2 text-sm">
      {toggle.enabled ? "On" : "Off"}
      <PluginEnabledSwitch plugin={plugin} toggle={toggle} />
    </label>
  );

/**
 * A bundled plugin's page: switch, readiness, settings, secrets and what it adds. A plugin that's
 * off needs nothing yet: its readiness shows once it's turned on.
 */
const BundledPluginPage = ({ plugin }: { plugin: BundledPluginInfo }) => {
  const mayToggle = useMayCall(["plugins", "setEnabled"]);
  const mayChangeSettings = useMayCall(["plugins", "updateSettings"]);
  const maySetSecrets = useMayCall(["plugins", "setSecrets"]);
  const toggle = usePluginToggle(plugin);
  const core = plugin.tier === "core";

  return (
    <SettingsSection
      title={
        <span className="flex items-center gap-2">
          <Icon name={plugin.icon} className="size-5" />
          {plugin.name}
        </span>
      }
      description={plugin.description}
      actions={<PluginHeaderControl plugin={plugin} toggle={toggle} />}
    >
      <div className="-mt-3 flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{CATEGORY_LABELS[plugin.category]}</Badge>
        {core ? <BuiltInBadge /> : <PluginStateBadge state={toggle.state} />}
      </div>
      {mayToggle || (core && !hasSettings(plugin)) ? null : (
        <AdminOnlyNote>
          {core
            ? "Only workspace admins can change this plugin's settings."
            : "Only workspace admins can turn this plugin on or off and change its settings."}
        </AdminOnlyNote>
      )}
      {isNotReady(toggle.state) ? (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden="true" />
          <span>{plugin.stateMessage ?? "This plugin needs configuration before it can run."}</span>
        </div>
      ) : null}
      {hasSettings(plugin) ? (
        <SettingsPanel title="Settings">
          <PluginSettings plugin={plugin} readOnly={!mayChangeSettings} />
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
  );
};

const PluginPage = ({
  onGone,
  pluginId,
}: {
  onGone: (title: string) => void;
  pluginId: string;
}) => {
  const workspace = useWorkspaceSlug();
  const { plugin } = useSuspenseQuery(
    orpc.plugins.get.queryOptions({ input: { pluginId, workspace } }),
  ).data;
  return plugin.origin === "bundled" ? (
    <BundledPluginPage plugin={plugin} />
  ) : (
    <WorkspacePluginPage onGone={onGone} plugin={plugin} />
  );
};

/**
 * Bundled or made in the workspace, a plugin's page. Once a workspace plugin is gone for the
 * viewer (deleted, or their own version reset), its read goes and the page says so: read again
 * with the rest, it would answer NOT_FOUND and the page would suspend on it.
 */
export const PluginDetail = ({ pluginId }: { pluginId: string }) => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const [gone, setGone] = useState<string | null>(null);
  if (gone !== null) {
    return (
      <ErrorState
        title={gone}
        message="Its sections are gone from every page that showed them."
        back={{ href: settingsHref(workspace, "plugins"), label: "All plugins" }}
        withHeader={false}
      />
    );
  }
  const onGone = (title: string) => {
    setGone(title);
    queryClient.removeQueries({
      queryKey: orpc.plugins.get.key({ input: { pluginId, workspace } }),
    });
  };
  return (
    <>
      <div className="mx-auto w-full max-w-5xl px-4 pt-5 md:px-8">
        <BackLink workspace={workspace} />
      </div>
      <PluginPage onGone={onGone} pluginId={pluginId} />
    </>
  );
};
