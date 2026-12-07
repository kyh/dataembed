"use client";

import { Progress } from "@repo/ui/components/progress";
import { noop } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";

import { desktopBridge } from "#/lib/desktop-bridge.ts";
import type { DesktopBridge, DesktopUpdateState } from "#/lib/desktop-bridge.ts";
import { siteConfig } from "#/lib/site-config.ts";

const UPDATE_TOAST = "desktop-update";

type Command = () => Promise<DesktopUpdateState>;

const showUpdate = (bridge: DesktopBridge, state: DesktopUpdateState) => {
  const follow = async (command: Command) => {
    showUpdate(bridge, await command());
  };

  const offer = (label: string, command: Command) => ({
    label,
    onClick: (event: { preventDefault: () => void }) => {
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

    case "installing": {
      toast.loading(`Restarting to install ${siteConfig.name} ${state.version}`, {
        ...lasting,
        action: undefined,
        description: undefined,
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

    case "idle": {
      toast.dismiss(UPDATE_TOAST);

      return;
    }

    default: {
      const exhaustive: never = state;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/**
 * The Mac app's updates. The app checks as it launches and when Check for Updates… asks, and each
 * page shows what it found as it loads. The download and the restart each wait for a click.
 * Renders nothing, and in a browser tab does nothing.
 */
export const DesktopUpdates = () => {
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the app's update-state events: its updater runs outside the page and reports each step through them
  useEffect(() => {
    const bridge = desktopBridge();

    if (bridge === null) {
      return noop;
    }

    const unsubscribe = bridge.onUpdateState((state) => {
      showUpdate(bridge, state);
    });

    const read = async () => {
      showUpdate(bridge, await bridge.updateState());
    };

    void read();

    return unsubscribe;
  }, []);

  return null;
};
