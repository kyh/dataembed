import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

import type { Pairing } from "./config";
import {
  configPath,
  pickPairing,
  readStore,
  savedPasswordFor,
  withPairing,
  withPassword,
  writeStore,
} from "./config";

const pairing = (id: string, name: string) =>
  ({
    bridge: { id, name, target: { host: "localhost", port: 10_001 } },
    bypass: null,
    token: `deb_${id}`,
    url: "https://app.example.com",
    workspace: { name: "Acme", slug: "acme" },
  }) satisfies Pairing;

const folder = await mkdtemp(path.join(tmpdir(), "bridge-config-"));

after(async () => {
  await rm(folder, { force: true, recursive: true });
});

describe("the bridge's credential file", () => {
  test("sits where each system keeps a user's settings, unless named", () => {
    const home = "/home/kim";
    assert.equal(
      configPath({ env: {}, home, platform: "linux" }),
      "/home/kim/.config/dataembed/bridge.json",
    );
    assert.equal(
      configPath({ env: { XDG_CONFIG_HOME: "/xdg" }, home, platform: "linux" }),
      "/xdg/dataembed/bridge.json",
    );
    assert.equal(
      configPath({ env: {}, home, platform: "darwin" }),
      "/home/kim/Library/Application Support/dataembed/bridge.json",
    );
    assert.match(
      configPath({ env: { APPDATA: "C:\\Users\\kim\\AppData\\Roaming" }, home, platform: "win32" }),
      /dataembed.bridge\.json$/u,
    );
    assert.equal(
      configPath({ env: { DATAEMBED_BRIDGE_CONFIG: "/x.json" }, home, platform: "linux" }),
      "/x.json",
    );
  });

  test("is written readable by its user alone, and goes once it holds nothing", async () => {
    const file = path.join(folder, "nested", "bridge.json");
    assert.deepEqual(await readStore(file), { pairings: [], passwords: [] });

    const password = {
      database: "crm",
      host: "localhost",
      password: "s3cret",
      port: 5432,
      user: "kim",
    };

    await writeStore({ pairings: [pairing("a", "Laptop")], passwords: [password] }, file);
    const { mode } = await stat(file);
    assert.equal((mode % 0o1000).toString(8), "600");
    assert.deepEqual(await readStore(file), {
      pairings: [pairing("a", "Laptop")],
      passwords: [password],
    });

    await writeStore({ pairings: [], passwords: [] }, file);
    assert.deepEqual(await readStore(file), { pairings: [], passwords: [] });
  });

  test("a password is saved per host, port, database and user, a new one replacing the old", () => {
    const login = { database: "crm", host: "localhost", port: 5432, user: "kim" };

    const saved = withPassword(withPassword([], { ...login, password: "old" }), {
      ...login,
      password: "new",
    });

    assert.equal(saved.length, 1);
    assert.equal(savedPasswordFor(saved, login), "new");
    assert.equal(savedPasswordFor(saved, { ...login, database: "other" }), null);
  });

  test("a bridge paired again replaces its pairing; one is picked by name, id, or alone", () => {
    const both = withPairing([pairing("a", "Laptop")], pairing("b", "Desktop"));
    assert.deepEqual(
      withPairing(both, pairing("a", "Laptop again")).map(({ bridge }) => bridge.name),
      ["Desktop", "Laptop again"],
    );
    assert.equal(pickPairing(both, "laptop")?.bridge.id, "a");
    assert.equal(pickPairing(both, "b")?.bridge.id, "b");
    assert.equal(pickPairing(both, undefined), null);
    assert.equal(pickPairing([pairing("a", "Laptop")], undefined)?.bridge.id, "a");
  });
});
