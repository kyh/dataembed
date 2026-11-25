import type { DesktopCommand, DesktopEvent } from "@repo/contract/bridge/desktop-shell";

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- the shell's events reach the page unparsed, as the preload hands them on
type Listener = (payload: unknown) => void;

// oxlint-disable-next-line anti-slop/no-unknown-returns -- main's answer reaches the page unparsed, which the bridge parses
type Answer = (command: DesktopCommand) => unknown;

const listeners = new Map<string, Set<Listener>>();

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

  Object.assign(window, {
    desktopBridge: {
      invoke: async (command: DesktopCommand) => {
        sent.push(command);

        return await Promise.resolve().then(() => answer(command));
      },
      on: (event: DesktopEvent, listener: Listener) => {
        const heard = listeners.get(event) ?? new Set<Listener>();

        heard.add(listener);
        listeners.set(event, heard);

        return () => {
          heard.delete(listener);
        };
      },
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
