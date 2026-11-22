import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";

import { z } from "zod";

import { DESKTOP_COMMANDS, DESKTOP_EVENTS, DESKTOP_MENU_ACTIONS } from "./desktop-bridge";

const shell = (path: string) =>
  readFileSync(new URL(`../../../desktop/src-tauri/${path}`, import.meta.url), "utf-8");

const listIn = (source: string, opening: RegExp, item: RegExp) => {
  const list = opening.exec(source)?.groups?.list;
  assert.ok(list !== undefined, `no ${opening.source}`);

  return new Set([...list.matchAll(item)].map((match) => match.groups?.name));
};

const commands = new Set<string>(Object.values(DESKTOP_COMMANDS));

describe("the Mac app bridge's names, as the shell's Rust declares them", () => {
  test("the app manifest lists every command the web app invokes, and no other", () => {
    assert.deepEqual(
      listIn(shell("build.rs"), /\.commands\(&\[(?<list>[^\]]*)\]/u, /"(?<name>\w+)"/gu),
      commands,
    );
  });

  test("the invoke handler answers each of them, and no other", () => {
    assert.deepEqual(
      listIn(
        shell("src/lib.rs"),
        /generate_handler!\[(?<list>[^\]]*)\]/u,
        /(?:updater|bridge|notify|links)::(?<name>\w+)/gu,
      ),
      commands,
    );
  });

  test("the web app's capability grants each of them, and no other", () => {
    const { permissions } = z
      .object({ permissions: z.array(z.string()) })
      .parse(JSON.parse(shell("capabilities/web-app.json")));

    assert.deepEqual(
      new Set(permissions.filter((permission) => !permission.startsWith("core:"))),
      new Set([...commands].map((command) => `allow-${command.replaceAll("_", "-")}`)),
    );
  });

  test("the shell emits the events and the menu actions the web app listens for", () => {
    const menu = shell("src/menu.rs");
    assert.ok(menu.includes(`"${DESKTOP_EVENTS.menuAction}"`));
    assert.ok(shell("src/updater.rs").includes(`"${DESKTOP_EVENTS.updateState}"`));
    assert.ok(shell("src/bridge.rs").includes(`"${DESKTOP_EVENTS.bridgeState}"`));
    assert.ok(shell("src/links.rs").includes(`"${DESKTOP_EVENTS.connectionLink}"`));

    for (const action of DESKTOP_MENU_ACTIONS) {
      assert.ok(menu.includes(`"${action}"`), action);
    }
  });
});
