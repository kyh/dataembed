"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import {
  settingsHref,
  settingsRootHref,
  workspaceOfPath,
} from "@repo/contract/workspace/workspace-paths";
import { desktopBridge } from "@/lib/desktop-bridge";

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
      return;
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
          return action satisfies never;
        }
      }
    });
  }, [router]);

  return null;
};
