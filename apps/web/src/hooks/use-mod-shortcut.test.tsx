import { mount, settled } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";

import { shortcutHint, useModShortcut } from "./use-mod-shortcut";

const SidePanel = ({ enabled, onPress }: { enabled: boolean; onPress: () => void }) => {
  useModShortcut("sidePanel", enabled, onPress);
  return null;
};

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

  test("is hinted with the key it binds", () => {
    assert.equal(shortcutHint("commandMenu"), "⌘K");
    assert.equal(shortcutHint("sidePanel"), "⌘J");
  });
});
