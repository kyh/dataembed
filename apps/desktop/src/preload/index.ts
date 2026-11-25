import {
  DESKTOP_APP_ORIGIN_ARG,
  desktopChannelOf,
  isDesktopCommand,
  isDesktopEvent,
} from "@repo/contract/bridge/desktop-shell";
import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";

const appOrigin = process.argv
  .find((argument) => argument.startsWith(DESKTOP_APP_ORIGIN_ARG))
  ?.slice(DESKTOP_APP_ORIGIN_ARG.length);

if (appOrigin !== undefined && globalThis.location.origin === appOrigin) {
  contextBridge.exposeInMainWorld("desktopBridge", {
    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- arguments and answers cross IPC as structured clones: main parses what it takes, the page what it gets
    invoke: async (command: string, argument?: unknown) => {
      if (!isDesktopCommand(command)) {
        throw new Error(`The desktop app has no command ${command}`);
      }

      const answer: unknown = await ipcRenderer.invoke(desktopChannelOf(command), argument);

      return answer;
    },
    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- what main sends crosses IPC unparsed, and the page's listener parses it
    on: (event: string, listener: (payload: unknown) => void) => {
      if (!isDesktopEvent(event)) {
        return () => null;
      }

      const channel = desktopChannelOf(event);

      // oxlint-disable-next-line anti-slop/no-unknown-parameters -- as above
      const forward = (_event: IpcRendererEvent, payload: unknown) => {
        listener(payload);
      };

      ipcRenderer.on(channel, forward);

      return () => {
        ipcRenderer.removeListener(channel, forward);
      };
    },
  });
}
