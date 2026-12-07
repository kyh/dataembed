import {
  DESKTOP_APP_ORIGIN_ARG,
  DESKTOP_COMMANDS,
  DESKTOP_EVENTS,
  desktopChannelOf,
} from "@repo/contract/bridge/desktop-shell";
import type {
  DesktopCommand,
  DesktopCommandKey,
  DesktopEvent,
  DesktopEventKey,
} from "@repo/contract/bridge/desktop-shell";
import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";

const appOrigin = process.argv
  .find((argument) => argument.startsWith(DESKTOP_APP_ORIGIN_ARG))
  ?.slice(DESKTOP_APP_ORIGIN_ARG.length);

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- arguments and answers cross IPC as structured clones: main parses what it takes, the page what it gets
const ask = async (command: DesktopCommand, argument?: unknown) => {
  const answer: unknown = await ipcRenderer.invoke(desktopChannelOf(command), argument);

  return answer;
};

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- what main sends crosses IPC unparsed, and the page's listener parses it
const listen = (event: DesktopEvent) => (listener: (payload: unknown) => void) => {
  const channel = desktopChannelOf(event);

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- as above
  const forward = (_event: IpcRendererEvent, payload: unknown) => {
    listener(payload);
  };

  ipcRenderer.on(channel, forward);

  return () => {
    ipcRenderer.removeListener(channel, forward);
  };
};

if (appOrigin !== undefined && globalThis.location.origin === appOrigin) {
  contextBridge.exposeInMainWorld("desktopBridge", {
    bridgeState: async () => await ask(DESKTOP_COMMANDS.bridgeState),
    checkForUpdates: async () => await ask(DESKTOP_COMMANDS.checkForUpdates),
    discoverDatabases: async () => await ask(DESKTOP_COMMANDS.discoverDatabases),
    downloadUpdate: async () => await ask(DESKTOP_COMMANDS.downloadUpdate),
    installUpdate: async () => await ask(DESKTOP_COMMANDS.installUpdate),
    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- the page's notice crosses IPC as a structured clone, and main parses it
    notify: async (notice: unknown) => await ask(DESKTOP_COMMANDS.notify, { notice }),
    onBridgeState: listen(DESKTOP_EVENTS.bridgeState),
    onConnectionLink: listen(DESKTOP_EVENTS.connectionLink),
    onMenuAction: listen(DESKTOP_EVENTS.menuAction),
    onUpdateState: listen(DESKTOP_EVENTS.updateState),
    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- as notify's
    pairBridge: async (code: unknown) => await ask(DESKTOP_COMMANDS.pairBridge, { code }),
    takeConnection: async () => await ask(DESKTOP_COMMANDS.takeConnection),
    unpairBridge: async () => await ask(DESKTOP_COMMANDS.unpairBridge),
    updateState: async () => await ask(DESKTOP_COMMANDS.updateState),
  } satisfies Record<DesktopCommandKey, (argument: never) => ReturnType<typeof ask>> &
    Record<DesktopEventKey, ReturnType<typeof listen>>);
}
