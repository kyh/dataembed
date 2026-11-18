"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { settingsRootHref, workspaceOfPath } from "@repo/contract/workspace/workspace-paths";
import { desktopBridge } from "@/lib/desktop-bridge";

/**
 * The Mac app's menu. Settings… (⌘,) opens the settings of the workspace on screen, and does
 * nothing outside one; DesktopUpdates answers Check for Updates…. Renders nothing, and in a
 * browser tab does nothing.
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
          // Read as the menu fires: `usePathname` in the root layout would suspend every page
          // below a workspace's dynamic segment.
          const workspace = workspaceOfPath(window.location.pathname);
          if (workspace !== null) {
            router.push(settingsRootHref(workspace));
          }
          break;
        }
        case "check-for-updates": {
          break;
        }
        default: {
          return action satisfies never;
        }
      }
    });
  }, [router]);

  return null;
};
