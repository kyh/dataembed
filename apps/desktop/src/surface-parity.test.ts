import assert from "node:assert/strict";
import { test } from "node:test";

import type { DesktopCommandKey } from "@repo/contract/bridge/desktop-shell";
import { DESKTOP_COMMANDS } from "@repo/contract/bridge/desktop-shell";
import { parityProblems } from "@repo/contract/surface-parity";

const UPDATES = "The installed app's own version. A page is always the deployed one.";
const THIS_COMPUTER = "Only the computer itself can. Anywhere else, pnpm bridge does the same.";

const EXTRAS: Record<DesktopCommandKey, string> = {
  bridgeState: THIS_COMPUTER,
  checkForUpdates: UPDATES,
  discoverDatabases: THIS_COMPUTER,
  downloadUpdate: UPDATES,
  installUpdate: UPDATES,
  notify: "A macOS notification of what the page already shows.",
  pairBridge: THIS_COMPUTER,
  takeConnection: "The postgres:// link macOS opened the app with. In a browser it is pasted.",
  unpairBridge: THIS_COMPUTER,
  updateState: UPDATES,
};

test("the Mac app does something the web app can't only with a reason", () => {
  assert.deepEqual(
    parityProblems({ extras: EXTRAS, gaps: {} }, Object.keys(DESKTOP_COMMANDS), []),
    [],
  );
});
