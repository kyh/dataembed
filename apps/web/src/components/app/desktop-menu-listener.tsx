"use client";

import { settingsRootHref, workspaceOfPath } from "@repo/contract/workspace/workspace-paths";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { desktopBridge } from "@/lib/desktop-bridge";

/**
 * The Mac app's menu. Settings… (⌘,) opens the settings of the workspace on screen, and does
 * nothing outside one. Renders nothing, and in a browser tab does nothing.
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

        default: {
          return action satisfies never;
        }
      }
    });
  }, [router]);

  return null;
};
