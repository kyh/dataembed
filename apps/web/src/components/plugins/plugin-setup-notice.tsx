"use client";

import Link from "next/link";
import { TriangleAlertIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";

import type { PluginInfo } from "@repo/contract/plugin/plugin-schema";
import { AppIcon } from "@/components/app/app-icon";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { useMayCallOnceKnown } from "@/hooks/use-may-call";
import { aiSetupMessageFor } from "@/lib/ai-setup-copy";

/** "Setup needed" for the plugins `pluginsNeedingSetup` picked, with where to fix each. */
export const PluginSetupNotice = ({ plugins }: { plugins: PluginInfo[] }) => {
  // Members can't change the AI settings: they're asked to go to an admin, with no link there.
  const mayChangeAi = useMayCallOnceKnown(["ai", "updateSettings"]);
  const workspace = useWorkspaceSlug();
  if (plugins.length === 0) {
    return null;
  }
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5 font-normal text-muted-foreground [&_svg]:text-amber-500"
          />
        }
      >
        <TriangleAlertIcon />
        <span className="hidden md:inline">
          {plugins.length === 1
            ? `${plugins[0]?.name}: setup needed`
            : `${plugins.length} plugins need setup`}
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-3">
        {plugins.map((plugin) => (
          <div key={plugin.id} className="flex gap-2.5">
            <AppIcon name={plugin.icon} className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium">{plugin.name}</p>
              <p className="text-xs text-muted-foreground">
                {plugin.statusMessage === null
                  ? "This plugin needs configuration before it can run."
                  : aiSetupMessageFor(plugin.statusMessage, mayChangeAi)}
              </p>
            </div>
          </div>
        ))}
        <div className="flex justify-end gap-2">
          {mayChangeAi ? (
            <Button
              variant="outline"
              size="xs"
              render={<Link href={settingsHref(workspace, "ai")} />}
              nativeButton={false}
            >
              Set up AI
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="xs"
            render={<Link href={settingsHref(workspace, "plugins")} />}
            nativeButton={false}
          >
            Plugin settings
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
};
