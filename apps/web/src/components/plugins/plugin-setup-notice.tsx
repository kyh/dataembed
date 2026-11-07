"use client";

import Link from "next/link";
import { TriangleAlertIcon } from "lucide-react";
import { Button, buttonVariants } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";

import { aiSetupMessageFor } from "@repo/contract/ai/ai-setup-copy";
import type { PluginInfo } from "@repo/contract/plugin/plugin-schema";
import { settingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCallOnceKnown } from "@repo/plugin-sdk/app";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";

/** "Not ready" for the plugins `pluginsNeedingSetup` picked, with why, and where to fix each. */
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
            ? `${plugins[0]?.name}: not ready`
            : `${plugins.length} plugins aren't ready`}
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-3">
        {plugins.map((plugin) => (
          <div key={plugin.id} className="flex gap-2.5">
            <Icon name={plugin.icon} className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium">{plugin.name}</p>
              <p className="text-xs text-muted-foreground">
                {plugin.stateMessage === null
                  ? "This plugin needs configuration before it can run."
                  : aiSetupMessageFor(plugin.stateMessage, mayChangeAi)}
              </p>
            </div>
          </div>
        ))}
        <div className="flex justify-end gap-2">
          {mayChangeAi ? (
            <Link
              href={settingsHref(workspace, "ai")}
              className={buttonVariants({ size: "xs", variant: "outline" })}
            >
              Set up AI
            </Link>
          ) : null}
          <Link
            href={settingsHref(workspace, "plugins")}
            className={buttonVariants({ size: "xs", variant: "outline" })}
          >
            Plugin settings
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
};
