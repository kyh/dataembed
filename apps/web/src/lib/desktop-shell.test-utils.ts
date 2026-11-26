import { DESKTOP_COMMANDS, DESKTOP_EVENTS } from "@repo/contract/bridge/desktop-shell";
import type { DesktopCommand, DesktopEvent } from "@repo/contract/bridge/desktop-shell";

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- the shell's events reach the page unparsed, as the preload hands them on
type Listener = (payload: unknown) => void;

// oxlint-disable-next-line anti-slop/no-unknown-returns -- main's answer reaches the page unparsed, which the bridge parses
type Answer = (command: DesktopCommand) => unknown;

const listeners = new Map<string, Set<Listener>>();

const on = (event: DesktopEvent) => (listener: Listener) => {
  const heard = listeners.get(event) ?? new Set<Listener>();

  heard.add(listener);
  listeners.set(event, heard);

  return () => {
    heard.delete(listener);
  };
};

const restoreShell = () => {
  listeners.clear();
  Reflect.deleteProperty(window, "desktopBridge");
};

/**
 * Stands in for the Mac app's preload (`apps/desktop/src/preload/index.ts`), which exists only
 * inside its window: `answer` is what main replies to each command, a throw its refusal. Returns
 * the commands asked, in order, and what takes the stand-in away.
 */
export const standInShell = (answer: Answer) => {
  const sent: DesktopCommand[] = [];

  const ask = (command: DesktopCommand) => async () => {
    sent.push(command);

    return await Promise.resolve().then(() => answer(command));
  };

  Object.assign(window, {
    desktopBridge: {
      bridgeState: ask(DESKTOP_COMMANDS.bridgeState),
      checkForUpdates: ask(DESKTOP_COMMANDS.checkForUpdates),
      discoverDatabases: ask(DESKTOP_COMMANDS.discoverDatabases),
      downloadUpdate: ask(DESKTOP_COMMANDS.downloadUpdate),
      installUpdate: ask(DESKTOP_COMMANDS.installUpdate),
      notify: ask(DESKTOP_COMMANDS.notify),
      onBridgeState: on(DESKTOP_EVENTS.bridgeState),
      onConnectionLink: on(DESKTOP_EVENTS.connectionLink),
      onMenuAction: on(DESKTOP_EVENTS.menuAction),
      onUpdateState: on(DESKTOP_EVENTS.updateState),
      pairBridge: ask(DESKTOP_COMMANDS.pairBridge),
      takeConnection: ask(DESKTOP_COMMANDS.takeConnection),
      unpairBridge: ask(DESKTOP_COMMANDS.unpairBridge),
      updateState: ask(DESKTOP_COMMANDS.updateState),
    },
  });

  return { restore: restoreShell, sent };
};

/** Sends `payload` on `event` as main does, to every listener of the stand-in shell. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- a test sends what main might, malformed too
export const emitFromShell = (event: DesktopEvent, payload: unknown) => {
  for (const listener of listeners.get(event) ?? []) {
    listener(payload);
  }
};
