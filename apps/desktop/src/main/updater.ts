import type { DesktopUpdateState } from "@repo/contract/bridge/desktop-shell-schema";
import electronUpdater from "electron-updater";

import { holdsUpdate, percentOf } from "./update-state";

const { autoUpdater } = electronUpdater;

/**
 * The update session: the shell checks once as it launches, a page reads what it found, and the
 * download and the restart each wait for a click. A failed check changes nothing, since the state is
 * only what a page shows.
 */
export const createUpdater = (
  enabled: boolean,
  announce: (state: DesktopUpdateState) => void,
  beforeInstall: () => void,
) => {
  let state: DesktopUpdateState = { status: "idle" };

  const publish = (next: DesktopUpdateState) => {
    state = next;
    announce(next);

    return next;
  };

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.logger = null;

  if (enabled) {
    autoUpdater.on("download-progress", ({ percent }) => {
      const now = percentOf(percent, 100);

      if (state.status === "downloading" && state.downloadPercent !== now) {
        publish({ downloadPercent: now, status: "downloading" });
      }
    });
  }

  const check = async () => {
    if (!enabled || holdsUpdate(state)) {
      return state;
    }

    const found = await autoUpdater.checkForUpdates();

    if (holdsUpdate(state)) {
      return state;
    }

    const version = found?.isUpdateAvailable === true ? found.updateInfo.version : null;

    return publish(version === null ? { status: "idle" } : { status: "available", version });
  };

  const download = async () => {
    if (state.status !== "available") {
      return state;
    }

    const { version } = state;
    publish({ downloadPercent: 0, status: "downloading" });

    try {
      await autoUpdater.downloadUpdate();

      return publish({ status: "downloaded", version });
    } catch (error) {
      return publish({
        message: error instanceof Error ? error.message : String(error),
        status: "error",
      });
    }
  };

  const install = () => {
    if (state.status !== "downloaded") {
      return state;
    }

    const shown = state;

    setImmediate(() => {
      try {
        beforeInstall();
        autoUpdater.quitAndInstall();
      } catch (error) {
        publish({
          message: error instanceof Error ? error.message : String(error),
          status: "error",
        });
      }
    });

    return shown;
  };

  return { check, download, enabled, install, state: () => state };
};
