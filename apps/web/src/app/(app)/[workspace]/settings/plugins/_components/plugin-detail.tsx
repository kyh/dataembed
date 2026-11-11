"use client";

import { useState } from "react";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { TriangleAlertIcon } from "lucide-react";
import { Badge } from "@repo/ui/components/badge";
import { Icon } from "@repo/ui/components/icon";
import { toast } from "@repo/ui/components/sonner";

import type { ActionTargetKind, BundledPluginInfo } from "@repo/contract/plugin/plugin-schema";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useUndo } from "@/components/activity/use-undo";
import { ErrorState } from "@/components/app/error-state";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import {
  SettingsBackLink,
  SettingsPanel,
  SettingsSection,
} from "@/components/settings/settings-nav";
import { parseObjectSchema } from "@/components/forms/json-schema";
import { JsonSchemaForm } from "@/components/forms/json-schema-form";
import { orpc } from "@/orpc/client";

import { ContributionRow } from "./contribution-row";
import { BuiltInBadge, CATEGORY_LABELS, PluginStateBadge } from "./plugin-badges";
import { contributionLabel } from "./plugin-contributions";
import { PluginEnabledSwitch } from "./plugin-list";
import { switchedOn, useUpdatePluginSettings, usePluginToggle } from "./plugin-mutations";
import type { PluginToggle } from "./plugin-mutations";
import type { PluginGone } from "./workspace-plugin-detail";
import { WorkspacePluginPage } from "./workspace-plugin-detail";

const TARGET_LABELS: Record<ActionTargetKind, string> = {
  attribute: "Field menu",
  object: "Object toolbar",
  records: "Selected records",
  workspace: "Workspace",
};

const PluginContributions = ({ plugin }: { plugin: BundledPluginInfo }) => {
  if (plugin.actions.length === 0 && plugin.contributions.length === 0) {
    return null;
  }
  return (
    <SettingsPanel
      title="What it adds"
      description={
        plugin.actions.length > 0
          ? "Actions appear in the grid, in the copilot and to external agents over MCP and the API."
          : undefined
      }
    >
      <ul className="flex flex-col divide-y">
        {plugin.actions.map((action) => (
          <ContributionRow
            key={action.id}
            icon={action.icon}
            title={action.title}
            badges={<Badge variant="secondary">{TARGET_LABELS[action.target]}</Badge>}
            description={action.description}
          />
        ))}
        {plugin.contributions.map((contribution) => (
          <ContributionRow
            key={`${contribution.kind}:${contribution.id}`}
            icon={contribution.icon}
            title={contribution.title}
            badges={<Badge variant="secondary">{contributionLabel(contribution)}</Badge>}
            description={contribution.description}
          />
        ))}
      </ul>
    </SettingsPanel>
  );
};

/** One without settings has an empty object schema. */
const hasSettings = (plugin: BundledPluginInfo) => {
  const { fields, unsupported } = parseObjectSchema(plugin.settings.schema);
  return fields.length > 0 || unsupported.length > 0;
};

/** Keyed by the values, so the form starts afresh once the page has the saved ones. */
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

const PluginHeaderControl = ({
  plugin,
  toggle,
}: {
  plugin: BundledPluginInfo;
  toggle: PluginToggle;
}) =>
  plugin.tier === "core" ? (
    <span className="text-sm text-muted-foreground">Core plugin · always on</span>
  ) : (
    <label className="flex items-center gap-2 text-sm">
      {switchedOn(toggle.shown) ? "On" : "Off"}
      <PluginEnabledSwitch plugin={plugin} toggle={toggle} />
    </label>
  );

/** A plugin that's off needs nothing yet: its readiness shows once it's turned on. */
const BundledPluginPage = ({ plugin }: { plugin: BundledPluginInfo }) => {
  const mayToggle = useMayCall(["plugins", "setEnabled"]);
  const mayChangeSettings = useMayCall(["plugins", "updateSettings"]);
  const toggle = usePluginToggle(plugin);
  const core = plugin.tier === "core";
  const workspace = useWorkspaceSlug();

  return (
    <SettingsSection
      title={
        <span className="flex items-center gap-2">
          <SettingsBackLink href={settingsHref(workspace, "plugins")} label="All plugins" />
          <Icon name={plugin.icon} className="size-5" />
          {plugin.name}
        </span>
      }
      description={plugin.description}
      actions={<PluginHeaderControl plugin={plugin} toggle={toggle} />}
    >
      <div className="-mt-3 flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{CATEGORY_LABELS[plugin.category]}</Badge>
        {core ? <BuiltInBadge /> : <PluginStateBadge shown={toggle.shown} />}
      </div>
      {mayToggle || (core && !hasSettings(plugin)) ? null : (
        <AdminOnlyNote>
          {core
            ? "Only workspace admins can change this plugin's settings."
            : "Only workspace admins can turn this plugin on or off and change its settings."}
        </AdminOnlyNote>
      )}
      {toggle.shown.state === "needs_configuration" ? (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden="true" />
          <span>{toggle.shown.reason}</span>
        </div>
      ) : null}
      {hasSettings(plugin) ? (
        <SettingsPanel title="Settings">
          <PluginSettings plugin={plugin} readOnly={!mayChangeSettings} />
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
  onGone: (gone: PluginGone) => void;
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
 * Once a workspace plugin is gone for the viewer, its read is dropped: read again it would answer
 * NOT_FOUND and the page would suspend on it. A removal's Undo is offered here, which outlives the
 * plugin's page, so the page comes back with the plugin.
 */
export const PluginDetail = ({ pluginId }: { pluginId: string }) => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const offerUndo = useUndo();
  const [gone, setGone] = useState<PluginGone["kind"] | null>(null);
  if (gone !== null) {
    return (
      <ErrorState
        title={gone === "removed" ? "Plugin removed" : "Plugin deleted"}
        message="Its sections are gone from every page that showed them."
        back={{ href: settingsHref(workspace, "plugins"), label: "All plugins" }}
        withHeader={false}
      />
    );
  }
  const onGone = (next: PluginGone) => {
    setGone(next.kind);
    queryClient.removeQueries({
      queryKey: orpc.plugins.get.key({ input: { pluginId, workspace } }),
    });
    switch (next.kind) {
      case "removed": {
        offerUndo(`${next.name} removed`, next.activityIds, () => setGone(null));
        break;
      }
      case "deleted": {
        toast.success(`${next.name} deleted`);
        break;
      }
      default: {
        next satisfies never;
      }
    }
  };
  return <PluginPage onGone={onGone} pluginId={pluginId} />;
};
