"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { ChevronRightIcon } from "lucide-react";
import { Badge } from "@repo/ui/components/badge";
import { Icon } from "@repo/ui/components/icon";
import { Switch } from "@repo/ui/components/switch";

import { aiSetupMessageFor } from "@repo/contract/ai/ai-setup-copy";
import type { PluginInfo } from "@repo/contract/plugin/plugin-schema";
import { isNotReady } from "@repo/contract/plugin/plugin-schema";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { SettingsSection } from "@/components/settings/settings-nav";
import { orpc } from "@/orpc/client";

import { BuiltInBadge, CATEGORY_LABELS, PluginStateBadge } from "./plugin-badges";
import { addsLine } from "./plugin-contributions";
import { usePluginToggle } from "./plugin-mutations";
import type { PluginToggle } from "./plugin-mutations";

/** The plugin's switch. Everyone sees it; it's disabled for those who may not turn plugins on. */
export const PluginEnabledSwitch = ({
  plugin,
  toggle,
}: {
  plugin: PluginInfo;
  toggle: PluginToggle;
}) => {
  const mayToggle = useMayCall(["plugins", "setEnabled"]);
  return (
    <Switch
      checked={toggle.enabled}
      disabled={toggle.pending || !mayToggle}
      aria-label={`${toggle.enabled ? "Turn off" : "Turn on"} ${plugin.name}`}
      onCheckedChange={(enabled) => toggle.setEnabled(enabled)}
    />
  );
};

/** A plugin's card: icon, name, category and description, with `control` beside them. */
const PluginCard = ({
  children,
  control,
  footer,
  plugin,
}: {
  children?: ReactNode;
  control?: ReactNode;
  footer: ReactNode;
  plugin: PluginInfo;
}) => {
  const workspace = useWorkspaceSlug();
  const adds = addsLine(plugin);
  return (
    <li className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-muted/50">
          <Icon name={plugin.icon} className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium">{plugin.name}</h3>
            <Badge variant="secondary">{CATEGORY_LABELS[plugin.category]}</Badge>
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
          href={settingsHref(workspace, `plugins/${plugin.id}`)}
          className="flex shrink-0 items-center gap-0.5 rounded-sm text-sm font-medium whitespace-nowrap outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {plugin.tier === "core" ? "Details" : "Configure"}
          <span className="sr-only"> {plugin.name}</span>
          <ChevronRightIcon className="size-4" aria-hidden="true" />
        </Link>
      </div>
    </li>
  );
};

/**
 * A plugin a workspace turns on or off: its switch, state, and whether it follows its default. A
 * plugin that's off needs nothing yet; its readiness shows once it's turned on.
 */
const SwitchedPluginCard = ({ plugin }: { plugin: PluginInfo }) => {
  const toggle = usePluginToggle(plugin);
  const mayChangeAi = useMayCall(["ai", "updateSettings"]);
  return (
    <PluginCard
      plugin={plugin}
      control={<PluginEnabledSwitch plugin={plugin} toggle={toggle} />}
      footer={
        <>
          <PluginStateBadge state={toggle.state} />
          {plugin.followsDefault && !toggle.pending ? <span>On by default</span> : null}
        </>
      }
    >
      {isNotReady(toggle.state) && plugin.stateMessage ? (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {aiSetupMessageFor(plugin.stateMessage, mayChangeAi)}
        </p>
      ) : null}
    </PluginCard>
  );
};

/**
 * Every plugin: those a workspace turns on or off ("Plugins", with their switches and readiness),
 * then what the app is made of ("Built-in", always on), each linking to its page.
 */
export const PluginList = () => {
  const { data } = useSuspenseQuery(orpc.plugins.list.queryOptions({ input: {} }));
  const mayToggle = useMayCall(["plugins", "setEnabled"]);
  const switched = data.plugins.filter((plugin) => plugin.tier !== "core");
  const builtIn = data.plugins.filter((plugin) => plugin.tier === "core");
  return (
    <>
      <SettingsSection
        title="Plugins"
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
      </SettingsSection>
      <SettingsSection title="Built-in" description="What the app is made of. Always on.">
        <ul aria-label="Built-in" className="grid gap-3 md:grid-cols-2">
          {builtIn.map((plugin) => (
            <PluginCard key={plugin.id} plugin={plugin} footer={<BuiltInBadge />} />
          ))}
        </ul>
      </SettingsSection>
    </>
  );
};
