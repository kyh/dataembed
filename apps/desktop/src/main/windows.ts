import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { DESKTOP_APP_ORIGIN_ARG } from "@repo/contract/bridge/desktop-shell";
import { app, BrowserWindow, shell } from "electron";
import type { WebContents } from "electron";

import {
  keeps,
  mayDownload,
  opensExternally,
  retriesLoad,
  retryDelayOf,
  route,
} from "./navigation.ts";
import type { Places } from "./window-place.ts";
import { MAIN_LABEL, nextLabel, placesSchema } from "./window-place.ts";

const CASCADE = 28;
const FIRST_PATH = "/workspaces";
const SIZE = { height: 800, minHeight: 600, minWidth: 800, width: 1200 } as const;

const load = async (window: BrowserWindow, url: string) => {
  try {
    await window.loadURL(url);
  } catch (error) {
    console.error(`[desktop] could not load ${url}`, error);
  }
};

const show = (window: BrowserWindow) => {
  if (window.isMinimized()) {
    window.restore();
  }

  window.show();
  window.focus();
};

const placeOf = (kept: Places[string] | undefined, at: { x: number; y: number } | null) => {
  const place: Electron.BrowserWindowConstructorOptions = { ...SIZE };

  if (kept !== undefined) {
    Object.assign(place, { height: kept.height, width: kept.width, x: kept.x, y: kept.y });
  }

  if (at !== null) {
    Object.assign(place, at);
  }

  return place;
};

interface WindowsOptions {
  allowed: readonly string[];
  appUrl: string;
  title: string;
}

const openExternally = async (url: string) => {
  if (!opensExternally(url)) {
    return;
  }

  try {
    await shell.openExternal(url);
  } catch (error) {
    console.error(`[desktop] could not open ${url} outside the app`, error);
  }
};

/**
 * The windows, each on the web app: the first is `main`, on `/workspaces`, and File → New Window
 * opens `window-2`, `window-3`… on the page the front window shows, each coming back where the last
 * window of its label was. Every web contents is pinned: our origin and GitHub's sign-in load in it,
 * a new-window request goes to the browser or Mail, no page gets a webview or a device permission,
 * and a download is the web app's own or nothing. A page that couldn't reach the server loads again
 * every couple of seconds until it does, or until the window goes somewhere else.
 */
export const createWindows = ({ allowed, appUrl, title }: WindowsOptions) => {
  const appOrigin = new URL(appUrl).origin;
  const placesFile = path.join(app.getPath("userData"), "windows.json");
  const labels = new Map<BrowserWindow, string>();

  const readPlaces = () => {
    try {
      return placesSchema.parse(JSON.parse(readFileSync(placesFile, "utf-8")));
    } catch {
      const none: Places = {};

      return none;
    }
  };

  const remember = (window: BrowserWindow, label: string) => {
    const bounds = window.getNormalBounds();

    try {
      writeFileSync(
        placesFile,
        JSON.stringify({
          ...readPlaces(),
          [label]: { ...bounds, maximized: window.isMaximized() },
        }),
      );
    } catch (error) {
      console.error("[desktop] could not keep where the window was", error);
    }
  };

  const isAppPage = (contents: WebContents) => {
    try {
      return new URL(contents.getURL()).origin === appOrigin;
    } catch {
      return false;
    }
  };

  const guard = (event: Electron.Event<{ url: string }>) => {
    if (!keeps(event.url, allowed)) {
      event.preventDefault();
    }
  };

  const guarded = new WeakSet<Electron.Session>();

  const pin = () => {
    app.on("web-contents-created", (_event, contents) => {
      contents.setWindowOpenHandler(({ url }) => {
        void openExternally(url);

        return { action: "deny" };
      });
      contents.on("will-attach-webview", (event) => {
        event.preventDefault();
      });
      contents.on("will-frame-navigate", guard);
      contents.on("will-redirect", guard);
      contents.session.setPermissionRequestHandler((_contents, _permission, answer) => {
        answer(false);
      });
      contents.session.setPermissionCheckHandler(() => false);

      if (!guarded.has(contents.session)) {
        guarded.add(contents.session);
        contents.session.on("will-download", (event, item) => {
          if (!mayDownload(item.getURL(), appUrl)) {
            event.preventDefault();
          }
        });
      }
    });
  };

  const build = (label: string, url: string, at: { x: number; y: number } | null) => {
    const kept = readPlaces()[label];

    const window = new BrowserWindow({
      ...placeOf(kept, at),
      show: false,
      title,
      webPreferences: {
        additionalArguments: [`${DESKTOP_APP_ORIGIN_ARG}${appOrigin}`],
        contextIsolation: true,
        nodeIntegration: false,
        preload: path.join(import.meta.dirname, "../preload/index.cjs"),
        sandbox: true,
        webSecurity: true,
      },
    });

    labels.set(window, label);
    window.on("page-title-updated", (event) => {
      event.preventDefault();
    });
    window.once("ready-to-show", () => {
      if (kept?.maximized === true) {
        window.maximize();
      }

      window.show();
    });
    window.on("close", () => {
      remember(window, label);
    });
    window.on("closed", () => {
      labels.delete(window);
    });

    let retry: NodeJS.Timeout | undefined;
    let failures = 0;

    window.webContents.on("did-start-navigation", ({ isMainFrame }) => {
      if (isMainFrame) {
        clearTimeout(retry);
      }
    });
    window.webContents.on("did-finish-load", () => {
      failures = 0;
    });
    window.webContents.on("did-fail-load", (_event, code, _description, failed, isMainFrame) => {
      if (isMainFrame && retriesLoad(code) && keeps(failed, allowed)) {
        retry = setTimeout(() => {
          if (!window.isDestroyed()) {
            void load(window, failed);
          }
        }, retryDelayOf(failures));
        failures += 1;
      }
    });

    void load(window, url);

    return window;
  };

  const open = () => [...labels.keys()].filter((window) => !window.isDestroyed());

  const createMain = () => build(MAIN_LABEL, route(appUrl, FIRST_PATH) ?? appUrl, null);

  const front = () => {
    const windows = open();

    return (
      windows.find((window) => window.isFocused()) ??
      windows.find((window) => labels.get(window) === MAIN_LABEL) ??
      windows[0] ??
      null
    );
  };

  const bringForward = () => {
    const window = front() ?? createMain();
    show(window);

    return window;
  };

  const openOther = () => {
    const from = front();
    const label = nextLabel([...labels.values()]);
    const url = from !== null && isAppPage(from.webContents) ? from.webContents.getURL() : null;

    const at =
      from === null ? null : { x: from.getBounds().x + CASCADE, y: from.getBounds().y + CASCADE };

    return build(label, url ?? route(appUrl, FIRST_PATH) ?? appUrl, at);
  };

  const openRoute = (window: BrowserWindow, target: string) => {
    const url = route(appUrl, target);

    if (url === null) {
      return false;
    }

    show(window);
    void load(window, url);

    return true;
  };

  return {
    bringForward,
    createMain,
    front,
    inFocus: () => open().some((window) => window.isFocused()),
    isAppPage,
    open,
    openOther,
    openRoute,
    pin,
  };
};

export type Windows = ReturnType<typeof createWindows>;
