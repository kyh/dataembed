import { existsSync } from "node:fs";
import path from "node:path";

import {
  DESKTOP_COMMANDS,
  DESKTOP_EVENTS,
  desktopChannelOf,
} from "@repo/contract/bridge/desktop-shell";
import type { DesktopCommand, DesktopEvent } from "@repo/contract/bridge/desktop-shell";
import type {
  DesktopAnswers,
  DesktopMenuAction,
  DesktopUpdateState,
} from "@repo/contract/bridge/desktop-shell-schema";
import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import { app, dialog, ipcMain, safeStorage } from "electron";
import { z } from "zod";

import { errorMessage } from "../error-message.ts";
import { createBridge } from "./bridge.ts";
import { createConnectionHold, LINK_SCHEMES, readLink } from "./links.ts";
import { installMenu } from "./menu.ts";
import { allowedOrigins } from "./navigation.ts";
import { createNotifier } from "./notify.ts";
import { relayInUtilityProcess } from "./relay-process.ts";
import { createUpdater } from "./updater.ts";
import { createWindows } from "./windows.ts";

const APP_NAME = "Dataembed";
const PACKAGED_URL = "https://www.dataembed.com";
const DEV_PORT = 3000;

const development = !app.isPackaged;
const appUrl = development ? `http://localhost:${process.env.PORT ?? DEV_PORT}` : PACKAGED_URL;
const appOrigin = new URL(appUrl).origin;

if (development) {
  app.setName(`${APP_NAME} (Dev)`);
  app.setPath("userData", `${app.getPath("userData")} (Dev)`);
} else {
  app.setName(APP_NAME);
}

const windows = createWindows({
  allowed: allowedOrigins(appUrl),
  appUrl,
  title: APP_NAME,
});

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- what main sends crosses IPC as a structured clone, which the page parses
const sendTo = (window: BrowserWindow | null, event: DesktopEvent, payload: unknown) => {
  if (window !== null && !window.isDestroyed() && windows.isAppPage(window.webContents)) {
    window.webContents.send(desktopChannelOf(event), payload);
  }
};

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- as above
const sendAll = (event: DesktopEvent, payload: unknown) => {
  for (const window of windows.open()) {
    sendTo(window, event, payload);
  }
};

const sendForward = (event: DesktopEvent, payload: DesktopMenuAction | null) => {
  const window = windows.bringForward();

  if (window.webContents.isLoadingMainFrame()) {
    window.webContents.once("did-finish-load", () => {
      sendTo(window, event, payload);
    });

    return;
  }

  sendTo(window, event, payload);
};

const updater = createUpdater(
  app.isPackaged && existsSync(path.join(process.resourcesPath, "app-update.yml")),
  (state: DesktopUpdateState) => {
    sendAll(DESKTOP_EVENTS.updateState, state);
  },
  async (quitting) => {
    await (quitting ? bridge.stop() : bridge.resume());
  },
);

const bridge = createBridge({
  folder: app.getPath("userData"),
  publish: (state) => {
    sendAll(DESKTOP_EVENTS.bridgeState, state);
  },
  relay: relayInUtilityProcess(path.join(import.meta.dirname, "relay.js")),
  sealer: {
    available: async () => await safeStorage.isAsyncEncryptionAvailable(),
    open: async (sealed) => {
      const opened = await safeStorage.decryptStringAsync(sealed);

      return opened.result;
    },
    seal: async (text) => await safeStorage.encryptStringAsync(text),
  },
});

const notify = createNotifier(appUrl, windows);
const connections = createConnectionHold();

const openLink = (text: string) => {
  const link = readLink(text);

  if (link === null) {
    console.warn(`[desktop] ignored a link: ${text.split(":")[0] ?? ""}`);

    return;
  }

  if (link.kind === "route") {
    if (!windows.openRoute(windows.bringForward(), link.path)) {
      console.warn("[desktop] ignored a dataembed:// link off the web app");
    }

    return;
  }

  connections.keep(link.connection, Date.now());
  sendForward(DESKTOP_EVENTS.connectionLink, null);
};

const linksIn = (argv: readonly string[]) =>
  argv.filter((argument) => LINK_SCHEMES.some((scheme) => argument.startsWith(`${scheme}:`)));

const askingWindow = (event: IpcMainInvokeEvent) => {
  const frame = event.senderFrame;
  const window = windows.open().find((candidate) => candidate.webContents === event.sender);

  if (
    frame === null ||
    frame.parent !== null ||
    frame.origin !== appOrigin ||
    window === undefined
  ) {
    return null;
  }

  return window;
};

const codeSchema = z.object({ code: z.string().trim().min(1).max(200) });

// oxlint-disable-next-line anti-slop/no-unknown-parameters, anti-slop/no-unknown-returns -- a command's argument and answer cross IPC as structured clones: parsed here, and by the page
type Answer = (window: BrowserWindow, argument: unknown) => unknown;

type Answering = {
  [C in DesktopCommand]: (
    ...asked: Parameters<Answer>
  ) => DesktopAnswers[C] | Promise<DesktopAnswers[C]>;
};

const answers = {
  [DESKTOP_COMMANDS.bridgeState]: () => bridge.state(),
  [DESKTOP_COMMANDS.checkForUpdates]: async () => await updater.check(),
  [DESKTOP_COMMANDS.discoverDatabases]: async () => await bridge.discover(),
  [DESKTOP_COMMANDS.downloadUpdate]: async () => await updater.download(),
  [DESKTOP_COMMANDS.installUpdate]: () => updater.install(),
  [DESKTOP_COMMANDS.notify]: (window, argument) => notify(window, argument),
  [DESKTOP_COMMANDS.pairBridge]: async (_window, argument) => {
    const parsed = codeSchema.safeParse(argument);

    return parsed.success
      ? await bridge.pair(appOrigin, parsed.data.code)
      : { bridge: null, message: "Type the pairing code.", status: "error" };
  },
  [DESKTOP_COMMANDS.takeConnection]: () => connections.take(Date.now()),
  [DESKTOP_COMMANDS.unpairBridge]: async () => await bridge.forget(),
  [DESKTOP_COMMANDS.updateState]: () => updater.state(),
} satisfies Answering;

const checkFromMenu = async () => {
  try {
    const state = await updater.check();

    if (state.status !== "idle") {
      return;
    }

    await dialog.showMessageBox(windows.bringForward(), {
      message: "You're up to date",
      detail: `${app.getName()} ${app.getVersion()} is the newest version.`,
      type: "info",
    });
  } catch (error) {
    await dialog.showMessageBox(windows.bringForward(), {
      detail: errorMessage(error),
      message: "Couldn't check for updates",
      type: "error",
    });
  }
};

const launchCheck = async () => {
  try {
    await updater.check();
  } catch (error) {
    console.warn("[desktop] the launch check for updates failed", error);
  }
};

const start = async () => {
  if (!app.requestSingleInstanceLock()) {
    app.quit();

    return;
  }

  app.enableSandbox();
  windows.pin();

  for (const scheme of LINK_SCHEMES) {
    app.setAsDefaultProtocolClient(scheme);
  }

  const early: string[] = linksIn(process.argv);

  app.on("open-url", (event, url) => {
    event.preventDefault();

    if (app.isReady()) {
      openLink(url);
    } else {
      early.push(url);
    }
  });
  app.on("second-instance", (_event, argv) => {
    windows.bringForward();

    for (const link of linksIn(argv)) {
      openLink(link);
    }
  });

  await app.whenReady();

  for (const command of Object.values(DESKTOP_COMMANDS)) {
    const answer: Answer = answers[command];

    ipcMain.handle(desktopChannelOf(command), async (event, argument) => {
      const window = askingWindow(event);

      if (window === null) {
        throw new Error(`${command} is answered only for the web app`);
      }

      return await answer(window, argument);
    });
  }

  installMenu({
    development,
    onCheckForUpdates: updater.enabled
      ? () => {
          void checkFromMenu();
        }
      : null,
    onMenuAction: (action) => {
      sendForward(DESKTOP_EVENTS.menuAction, action);
    },
    onNewWindow: () => {
      windows.openOther();
    },
  });

  windows.createMain();
  await bridge.resume();

  for (const link of early.splice(0)) {
    openLink(link);
  }

  if (updater.enabled) {
    void launchCheck();
  }

  app.on("activate", () => {
    if (windows.open().length === 0) {
      windows.createMain();
    }
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  let stopped = false;

  app.on("before-quit", (event) => {
    if (stopped) {
      return;
    }

    event.preventDefault();
    stopped = true;
    void bridge.stop().finally(() => {
      app.quit();
    });
  });
};

const run = async () => {
  try {
    await start();
  } catch (error) {
    console.error("[desktop] Dataembed failed to start", error);
    dialog.showErrorBox(`${APP_NAME} failed to start`, String(error));
    app.exit(1);
  }
};

void run();

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    app.quit();
  });
}
