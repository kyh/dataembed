"use client";

import Link from "next/link";
import { useSuspenseQuery } from "@tanstack/react-query";
import { ChevronRightIcon } from "lucide-react";
import { Badge } from "@repo/ui/components/badge";
import { Switch } from "@repo/ui/components/switch";

import type { PluginInfo } from "@repo/contract/plugin/plugin-schema";
import { AppIcon } from "@/components/app/app-icon";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { SettingsSection } from "@/components/settings/settings-nav";
import { useIsWorkspaceAdmin } from "@/hooks/use-is-workspace-admin";
import { aiSetupMessageFor } from "@/lib/ai-setup-copy";
import { orpc } from "@/orpc/react";

import { CATEGORY_LABELS, PluginStatusBadge } from "./plugin-badges";
import { usePluginToggle } from "./plugin-mutations";
import type { PluginToggle } from "./plugin-mutations";

/** The plugin's switch. Members see it, disabled: only admins turn plugins on and off. */
export const PluginEnabledSwitch = ({
  admin,
  plugin,
  toggle,
}: {
  admin: boolean;
  plugin: PluginInfo;
  toggle: PluginToggle;
}) => (
  <Switch
    checked={toggle.enabled}
    disabled={toggle.pending || !admin}
    aria-label={`${toggle.enabled ? "Turn off" : "Turn on"} ${plugin.name}`}
    onCheckedChange={(enabled) => toggle.setEnabled(enabled)}
  />
);

const PluginCard = ({ admin, plugin }: { admin: boolean; plugin: PluginInfo }) => {
  const toggle = usePluginToggle(plugin);
  const adds = [
    plugin.actions.length > 0
      ? `${plugin.actions.length} ${plugin.actions.length === 1 ? "action" : "actions"}`
      : null,
    plugin.fieldTypes.length > 0
      ? `${plugin.fieldTypes.length} field ${plugin.fieldTypes.length === 1 ? "type" : "types"}`
      : null,
  ].filter((part) => part !== null);
  return (
    <li className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-muted/50">
          <AppIcon name={plugin.icon} className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium">{plugin.name}</h3>
            <Badge variant="secondary">{CATEGORY_LABELS[plugin.category]}</Badge>
          </div>
          <p className="text-sm text-muted-foreground">{plugin.description}</p>
        </div>
        <PluginEnabledSwitch admin={admin} plugin={plugin} toggle={toggle} />
      </div>
      {/* A plugin that's off needs nothing yet; its readiness shows once it's turned on. */}
      {toggle.enabled && plugin.status === "needs_configuration" && plugin.statusMessage ? (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {aiSetupMessageFor(plugin.statusMessage, admin)}
        </p>
      ) : null}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <PluginStatusBadge enabled={toggle.enabled} plugin={plugin} />
          {adds.length > 0 ? <span>Adds {adds.join(" and ")}</span> : null}
        </div>
        <Link
          href={`/settings/plugins/${plugin.id}`}
          className="flex items-center gap-0.5 rounded-sm text-sm font-medium outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          Configure<span className="sr-only"> {plugin.name}</span>
          <ChevronRightIcon className="size-4" aria-hidden="true" />
        </Link>
      </div>
    </li>
  );
};

/** Every available plugin with its switch, readiness and a link to its settings. */
export const PluginList = () => {
  const { data } = useSuspenseQuery(orpc.plugins.list.queryOptions({ input: {} }));
  const admin = useIsWorkspaceAdmin();
  return (
    <SettingsSection
      title="Plugins"
      description="Features ship as plugins on the same API the core uses. Turn them on per workspace, then give them what they need — keys, settings — on their page."
    >
      {admin ? null : (
        <AdminOnlyNote>
          Only workspace admins can turn plugins on or off and configure them.
        </AdminOnlyNote>
      )}
      <ul aria-label="Plugins" className="grid gap-3 md:grid-cols-2">
        {data.plugins.map((plugin) => (
          <PluginCard key={plugin.id} admin={admin} plugin={plugin} />
        ))}
      </ul>
    </SettingsSection>
  );
};
