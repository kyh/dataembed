"use client";

import {
  settingsHref,
  settingsRootHref,
  workspaceOfPath,
} from "@repo/contract/workspace/workspace-paths";
import { noop } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { desktopBridge } from "#/lib/desktop-bridge.ts";

/**
 * The Mac app's menu. Settings… (⌘,) opens the settings of the workspace on screen, Bridge… its
 * data sources, where the app pairs; each does nothing outside a workspace. Renders nothing, and
 * in a browser tab does nothing.
 */
export const DesktopMenuListener = () => {
  const router = useRouter();

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the app's menu-action events: its menu lives outside the page
  useEffect(() => {
    const bridge = desktopBridge();

    if (bridge === null) {
      return noop;
    }

    return bridge.onMenuAction((action) => {
      switch (action) {
        case "open-settings": {
          const workspace = workspaceOfPath(window.location.pathname);

          if (workspace !== null) {
            router.push(settingsRootHref(workspace));
          }

          return;
        }

        case "open-bridges": {
          const workspace = workspaceOfPath(window.location.pathname);

          if (workspace !== null) {
            router.push(settingsHref(workspace, "data-sources"));
          }

          return;
        }

        default: {
          const exhaustive: never = action;
          throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
        }
      }
    });
  }, [router]);

  return null;
};
