"use client";

import type { BundledPluginSummary, PluginSummary } from "@repo/contract/plugin/plugin-schema";
import { isBundled } from "@repo/contract/plugin/plugin-schema";
import type { WorkspacePluginSummary } from "@repo/contract/plugin/workspace-plugin-schema";
import { pluginComponentsHref, pluginSettingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Badge } from "@repo/ui/components/badge";
import { Icon } from "@repo/ui/components/icon";
import { Switch } from "@repo/ui/components/switch";
import { useSuspenseQuery } from "@tanstack/react-query";
import { ChevronRightIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { AdminOnlyNote } from "#/components/settings/admin-only-note.tsx";
import { SettingsGroup, SettingsPage } from "#/components/settings/settings-page.tsx";
import { orpc } from "#/orpc/client.ts";

import {
  CATEGORY_LABELS,
  PluginStateBadge,
  PluginStateNote,
  WorkspacePluginVersionBadge,
} from "./plugin-badges.tsx";
import { addsLine, hasSettings } from "./plugin-contributions.ts";
import { PluginEditor } from "./plugin-editor.tsx";
import { switchedOn, usePluginToggle } from "./plugin-mutations.ts";
import type { PluginToggle, ShownStatus } from "./plugin-mutations.ts";

export const PluginEnabledSwitch = ({
  plugin,
  toggle,
}: {
  plugin: BundledPluginSummary;
  toggle: PluginToggle;
}) => {
  const mayToggle = useMayCall(["plugins", "setEnabled"]);
  const on = switchedOn(toggle.shown);

  return (
    <Switch
      checked={on}
      disabled={toggle.shown.state === "switching" || !mayToggle}
      aria-label={`${on ? "Turn off" : "Turn on"} ${plugin.name}`}
      onCheckedChange={(enabled) => {
        toggle.setEnabled(enabled);
      }}
    />
  );
};

const linkLabelOf = (plugin: PluginSummary) =>
  plugin.origin === "bundled" && hasSettings(plugin) ? "Configure" : "Details";

const PluginCard = ({
  children,
  control,
  footer,
  plugin,
}: {
  children?: ReactNode;
  control?: ReactNode;
  footer: ReactNode;
  plugin: PluginSummary;
}) => {
  const workspace = useWorkspaceSlug();
  const adds = addsLine(plugin);

  return (
    <li className="flex flex-col gap-3 rounded-card border bg-fill-hover p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-muted/50">
          <Icon name={plugin.icon} className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-title font-[560]">{plugin.name}</h3>
            {plugin.origin === "bundled" ? (
              <Badge variant="secondary">{CATEGORY_LABELS[plugin.category]}</Badge>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">{plugin.description}</p>
        </div>
        {control}
      </div>
      {children}
      <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {footer}
          {adds === null ? null : <span>{adds}</span>}
        </div>
        <Link
          href={pluginSettingsHref(workspace, plugin.id)}
          className="flex shrink-0 items-center gap-0.5 rounded-sm text-sm font-medium whitespace-nowrap outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {linkLabelOf(plugin)}
          <span className="sr-only"> {plugin.name}</span>
          <ChevronRightIcon className="size-4" aria-hidden="true" />
        </Link>
      </div>
    </li>
  );
};

const onByDefault = (shown: ShownStatus) =>
  (shown.state === "enabled" || shown.state === "needs_configuration") && shown.byDefault;

const SwitchedPluginCard = ({ plugin }: { plugin: BundledPluginSummary }) => {
  const toggle = usePluginToggle(plugin);

  return (
    <PluginCard
      plugin={plugin}
      control={<PluginEnabledSwitch plugin={plugin} toggle={toggle} />}
      footer={
        <>
          <PluginStateBadge shown={toggle.shown} />
          {onByDefault(toggle.shown) ? <span>On by default</span> : null}
        </>
      }
    >
      <PluginStateNote shown={toggle.shown} />
    </PluginCard>
  );
};

const WorkspacePluginCard = ({ plugin }: { plugin: WorkspacePluginSummary }) => (
  <PluginCard plugin={plugin} footer={<WorkspacePluginVersionBadge version={plugin.version} />} />
);

const CorePluginRow = ({ plugin }: { plugin: BundledPluginSummary }) => {
  const workspace = useWorkspaceSlug();

  return (
    <li>
      <Link
        href={pluginSettingsHref(workspace, plugin.id)}
        className="flex items-center gap-3 px-4 py-3 outline-none hover:bg-accent/40 focus-visible:bg-accent/40"
      >
        <Icon name={plugin.icon} className="size-4 shrink-0 text-muted-foreground" />
        <span className="shrink-0 text-sm font-medium">{plugin.name}</span>
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {plugin.description}
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>
    </li>
  );
};

export const PluginList = () => {
  const workspace = useWorkspaceSlug();
  const { data } = useSuspenseQuery(orpc.plugins.list.queryOptions({ input: { workspace } }));
  const mayToggle = useMayCall(["plugins", "setEnabled"]);
  const bundled = data.plugins.filter(isBundled);
  const switched = bundled.filter((plugin) => plugin.tier !== "core");
  const core = bundled.filter((plugin) => plugin.tier === "core");
  const made = data.plugins.flatMap((plugin) => (plugin.origin === "workspace" ? [plugin] : []));

  return (
    <SettingsPage
      title="Plugins"
      actions={useMayCall(["plugins", "create"]) ? <PluginEditor /> : null}
      description="Features ship as plugins on the same API the core uses. Turn them on or off per workspace, then give them what they need — keys, settings — on their page."
    >
      {mayToggle ? null : (
        <AdminOnlyNote>
          Only workspace admins can turn plugins on or off and configure them.
        </AdminOnlyNote>
      )}
      <ul aria-label="Plugins" className="grid gap-3 md:grid-cols-2">
        {switched.map((plugin) => (
          <SwitchedPluginCard key={plugin.id} plugin={plugin} />
        ))}
      </ul>
      <SettingsGroup
        title="Made in this workspace"
        description={
          <>
            Sections the copilot or an agent built for this workspace, from the app&apos;s{" "}
            <Link href={pluginComponentsHref(workspace)} className="underline underline-offset-4">
              components
            </Link>
            . Each is its maker&apos;s own until an admin saves it for everyone.
          </>
        }
      >
        {made.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            None yet. Ask the copilot for a section that shows what you need.
          </p>
        ) : (
          <ul aria-label="Made in this workspace" className="grid gap-3 md:grid-cols-2">
            {made.map((plugin) => (
              <WorkspacePluginCard key={plugin.id} plugin={plugin} />
            ))}
          </ul>
        )}
      </SettingsGroup>
      <SettingsGroup title="Core plugins" description="What the app is made of. Always on.">
        <ul aria-label="Core plugins" className="divide-y rounded-card border bg-fill-hover">
          {core.map((plugin) => (
            <CorePluginRow key={plugin.id} plugin={plugin} />
          ))}
        </ul>
      </SettingsGroup>
    </SettingsPage>
  );
};
