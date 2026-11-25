import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

import type { Sealer } from "./passwords";
import { sealedVault } from "./passwords";

const folder = await mkdtemp(path.join(tmpdir(), "desktop-vault-"));

after(async () => {
  await rm(folder, { force: true, recursive: true });
});

const reversed: Sealer = {
  available: () => true,
  open: (sealed) => [...sealed.toString("utf-8")].toReversed().join(""),
  seal: (text) => Buffer.from([...text].toReversed().join("")),
};

const crm = { database: "crm", host: "localhost", port: 54_522, user: "kim" };

const modeOf = async (file: string) => {
  const { mode } = await stat(file);

  return (mode % 0o1000).toString(8);
};

describe("the Mac app's passwords", () => {
  test("keeps one per login, sealed, in a file only this user reads", async () => {
    const file = path.join(folder, "sealed.json");
    const vault = sealedVault(file, reversed);

    assert.equal(await vault.lookup(crm), null);
    await vault.keep(crm, "first");
    await vault.keep({ ...crm, database: "warehouse" }, "other");
    await vault.keep(crm, "second-password");

    assert.equal(await vault.lookup(crm), "second-password");
    assert.equal(await vault.lookup({ ...crm, database: "warehouse" }), "other");
    assert.equal(await vault.lookup({ ...crm, port: 5432 }), null, "another port is another login");
    assert.doesNotMatch(await readFile(file, "utf-8"), /second-password/u);
    assert.equal(await modeOf(file), "600");

    await vault.forget();
    assert.equal(await vault.lookup(crm), null);
  });

  test("with no key to seal with, keeps them readable by this user alone", async () => {
    const file = path.join(folder, "plain.json");
    const vault = sealedVault(file, { ...reversed, available: () => false });

    await vault.keep(crm, "kept");
    assert.equal(await vault.lookup(crm), "kept");
    assert.equal(await modeOf(file), "600");
  });
});
