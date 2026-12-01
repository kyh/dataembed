import type { DesktopNotifyOutcome } from "@repo/contract/bridge/desktop-shell-schema";
import { desktopNoticeSchema } from "@repo/contract/bridge/desktop-shell-schema";
import { Notification } from "electron";
import type { BrowserWindow } from "electron";
import { z } from "zod";

import { route } from "./navigation.ts";
import { checkNotice, createNoticeGate } from "./notices.ts";
import type { Windows } from "./windows.ts";

const askedSchema = z.object({ notice: desktopNoticeSchema });

const refused = (message: string) =>
  ({ message, status: "refused" }) satisfies DesktopNotifyOutcome;

/**
 * Native notifications a page asks for: shown only while no window of the app has the focus, five a
 * minute and each tag once, and a click brings the asking window forward on the page it names. The
 * OS has the last word: a person who turned the app's notifications off sees none.
 */
export const createNotifier = (appUrl: string, windows: Windows) => {
  const admit = createNoticeGate();
  const shown = new Set<Notification>();

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- the page's argument crosses IPC as a structured clone, parsed here
  return (asking: BrowserWindow | null, argument: unknown) => {
    const parsed = askedSchema.safeParse(argument);

    if (!parsed.success) {
      return refused("The notice must have a title, a body, a path and a tag.");
    }

    const { notice } = parsed.data;
    const checked = checkNotice(notice);

    if (checked !== null) {
      return checked;
    }

    if (route(appUrl, notice.path) === null) {
      return refused("The path must be one of the web app's.");
    }

    if (windows.inFocus()) {
      return { status: "in-focus" } satisfies DesktopNotifyOutcome;
    }

    const gated = admit(notice.tag, Date.now());

    if (gated !== null) {
      return gated;
    }

    if (!Notification.isSupported()) {
      return refused("This computer shows no notifications.");
    }

    const shownNotice = new Notification({ body: notice.body, title: notice.title });
    shown.add(shownNotice);
    shownNotice.on("click", () => {
      shown.delete(shownNotice);
      const target = asking !== null && !asking.isDestroyed() ? asking : windows.bringForward();
      windows.openRoute(target, notice.path);
    });
    shownNotice.on("close", () => {
      shown.delete(shownNotice);
    });
    shownNotice.show();

    return { status: "shown" } satisfies DesktopNotifyOutcome;
  };
};
