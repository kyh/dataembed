import type { DesktopUpdateState } from "@repo/contract/bridge/desktop-shell-schema";
import electronUpdater from "electron-updater";

import { holdsUpdate, percentOf } from "./update-state.ts";

const { autoUpdater } = electronUpdater;

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- a caught error is whatever was thrown
const isEmptyFeed = (error: unknown) =>
  error instanceof Error &&
  "code" in error &&
  error.code === "ERR_UPDATER_INVALID_UPDATE_INFO" &&
  error.message.endsWith("rawData: null");

const checkFeed = async () => {
  try {
    return await autoUpdater.checkForUpdates();
  } catch (error) {
    if (isEmptyFeed(error)) {
      return null;
    }

    throw error;
  }
};

/**
 * The update session: the shell checks once as it launches, a page reads what it found, and the
 * download and the restart each wait for a click, and a downloaded update also installs when the
 * app quits, as electron-updater does by default. A failed check changes nothing, since the state is
 * only what a page shows.
 */
export const createUpdater = (
  enabled: boolean,
  announce: (state: DesktopUpdateState) => void,
  installing: (quitting: boolean) => Promise<void>,
) => {
  let state: DesktopUpdateState = { status: "idle" };

  const publish = (next: DesktopUpdateState) => {
    state = next;
    announce(next);

    return next;
  };

  autoUpdater.autoDownload = false;
  autoUpdater.logger = null;

  if (enabled) {
    autoUpdater.on("error", (error) => {
      void installFailed(error.message);
    });
    autoUpdater.on("download-progress", ({ percent }) => {
      const now = percentOf(percent, 100);

      if (state.status === "downloading" && state.downloadPercent !== now) {
        publish({ downloadPercent: now, status: "downloading" });
      }
    });
  }

  const installFailed = async (message: string) => {
    if (state.status !== "installing") {
      return;
    }

    publish({ message, status: "error" });
    await installing(false);
  };

  const installNow = async () => {
    try {
      await installing(true);

      if (state.status !== "installing") {
        return;
      }

      autoUpdater.quitAndInstall();
    } catch (error) {
      await installFailed(error instanceof Error ? error.message : String(error));
    }
  };

  const check = async () => {
    if (!enabled) {
      return state;
    }

    if (holdsUpdate(state)) {
      return publish(state);
    }

    const found = await checkFeed();

    if (holdsUpdate(state)) {
      return publish(state);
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

    const shown = publish({ status: "installing", version: state.version });

    setImmediate(() => {
      void installNow();
    });

    return shown;
  };

  return { check, download, enabled, install, state: () => state };
};
