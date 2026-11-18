"use client";

import { useEffect } from "react";
import { Progress } from "@repo/ui/components/progress";
import { toast } from "@repo/ui/components/sonner";

import { desktopBridge } from "@/lib/desktop-bridge";
import type { DesktopBridge, DesktopUpdateState } from "@/lib/desktop-bridge";
import { siteConfig } from "@/lib/site-config";

const UPDATE_TOAST = "desktop-update";

type Command = () => Promise<DesktopUpdateState>;

/**
 * One toast follows an update from found to installed, replaced in place as the app reports.
 * Sonner merges a replacement into the toast it replaces, so each call names every option it
 * uses: nothing from the last state lingers.
 */
const showUpdate = (bridge: DesktopBridge, state: DesktopUpdateState): void => {
  const follow = async (command: Command) => {
    showUpdate(bridge, await command());
  };
  const offer = (label: string, command: Command) => ({
    label,
    onClick: (event: { preventDefault: () => void }) => {
      // The toast stays, for what the app reports next to replace.
      event.preventDefault();
      void follow(command);
    },
  });
  const lasting = { closeButton: true, duration: Number.POSITIVE_INFINITY, id: UPDATE_TOAST };
  switch (state.status) {
    case "available": {
      toast(`${siteConfig.name} ${state.version} is available`, {
        ...lasting,
        action: offer("Download", bridge.downloadUpdate),
        description: undefined,
      });
      return;
    }
    case "downloading": {
      toast.loading("Downloading the update", {
        ...lasting,
        action: undefined,
        closeButton: false,
        description: (
          <Progress
            aria-label="Downloading the update"
            className="mt-1.5"
            value={state.downloadPercent}
          />
        ),
      });
      return;
    }
    case "downloaded": {
      toast.success(`${siteConfig.name} ${state.version} is ready`, {
        ...lasting,
        action: offer("Restart", bridge.installUpdate),
        description: "Restart to finish installing it.",
      });
      return;
    }
    case "error": {
      toast.error("Couldn't update", {
        ...lasting,
        action: offer("Try again", bridge.checkForUpdates),
        description: state.message,
      });
      return;
    }
    case "idle":
    case "checking":
    case "not-available": {
      toast.dismiss(UPDATE_TOAST);
      return;
    }
    default: {
      return state satisfies never;
    }
  }
};

/**
 * The Mac app's updates. It checks as the page loads; the download and the restart each wait for
 * a click. Renders nothing, and in a browser tab does nothing.
 */
export const DesktopUpdates = () => {
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the app's update-state events: its updater runs outside the page and reports each step through them
  useEffect(() => {
    const bridge = desktopBridge();
    if (bridge === null) {
      return;
    }
    const unsubscribe = bridge.onUpdateState((state) => showUpdate(bridge, state));
    const check = async () => {
      showUpdate(bridge, await bridge.checkForUpdates());
    };
    void check();
    return unsubscribe;
  }, []);

  return null;
};
