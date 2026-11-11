import { mount, settled } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { renderToString } from "react-dom/server";

import type { Shortcut } from "./use-mod-shortcut";
import { useModShortcut, useShortcutHint } from "./use-mod-shortcut";

const SidePanel = ({ enabled, onPress }: { enabled: boolean; onPress: () => void }) => {
  useModShortcut("sidePanel", enabled, onPress);
  return null;
};

const Hint = ({ shortcut }: { shortcut: Shortcut }) => useShortcutHint(shortcut);

/** How many times the side panel's shortcut fired for each key press, while `enabled`. */
const pressesOf = async (t: TestContext, enabled: boolean, presses: KeyboardEventInit[]) => {
  let count = 0;
  const { unmount } = await mount(<SidePanel enabled={enabled} onPress={() => (count += 1)} />);
  t.after(unmount);
  for (const press of presses) {
    await settled(() => window.dispatchEvent(new KeyboardEvent("keydown", press)));
  }
  return count;
};

describe("a ⌘ shortcut", () => {
  test("fires on ⌘ or Ctrl with its key, in either case, and not with Alt or alone", async (t) => {
    const count = await pressesOf(t, true, [
      { key: "j", metaKey: true },
      { ctrlKey: true, key: "J" },
      { altKey: true, key: "j", metaKey: true },
      { key: "j" },
      { key: "k", metaKey: true },
    ]);
    assert.equal(count, 2);
  });

  test("fires nothing while disabled", async (t) => {
    assert.equal(await pressesOf(t, false, [{ key: "j", metaKey: true }]), 0);
  });

  test("is hinted with the key it binds, as the device spells the modifier", async (t) => {
    const hintOf = async (shortcut: Shortcut) => {
      const { container, unmount } = await mount(<Hint shortcut={shortcut} />);
      t.after(unmount);
      return container.textContent;
    };
    assert.equal(await hintOf("commandMenu"), "Ctrl+K");
    t.mock.getter(navigator, "userAgent", () => "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)");
    assert.equal(await hintOf("sidePanel"), "⌘J");
    assert.equal(renderToString(<Hint shortcut="sidePanel" />), "Ctrl+J", "the server can't tell");
  });
});
