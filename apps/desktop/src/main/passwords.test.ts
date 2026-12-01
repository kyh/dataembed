import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

import { codePointsOf } from "@repo/contract/code-points";
import { runInOrder } from "@repo/contract/run-in-order";

import type { Sealer } from "./passwords.ts";
import { sealedVault } from "./passwords.ts";

const folder = await mkdtemp(path.join(tmpdir(), "desktop-vault-"));

after(async () => {
  await rm(folder, { force: true, recursive: true });
});

const reversed: Sealer = {
  available: async () => await Promise.resolve(true),
  open: async (sealed) =>
    await Promise.resolve(codePointsOf(sealed.toString("utf-8")).toReversed().join("")),
  seal: async (text) =>
    await Promise.resolve(Buffer.from(codePointsOf(text).toReversed().join(""))),
};

const crm = { database: "crm", host: "localhost", port: 54_522, user: "kim" };

const PRIVATE_MODE = process.platform === "win32" ? "666" : "600";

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
    assert.equal(await modeOf(file), PRIVATE_MODE);

    await vault.forget();
    assert.equal(await vault.lookup(crm), null);
  });

  test("with no key to seal with, keeps them readable by this user alone", async () => {
    const file = path.join(folder, "plain.json");

    const vault = sealedVault(file, {
      ...reversed,
      available: async () => await Promise.resolve(false),
    });

    await vault.keep(crm, "kept");
    assert.equal(await vault.lookup(crm), "kept");
    assert.equal(await modeOf(file), PRIVATE_MODE);
  });

  test("keeps every one of several kept at once", async () => {
    const vault = sealedVault(path.join(folder, "together.json"), reversed);
    const logins = ["a", "b", "c", "d"].map((database) => ({ ...crm, database }));

    await Promise.all(
      logins.map(async (login) => {
        await vault.keep(login, login.database);
      }),
    );

    await runInOrder(logins, async (login) => {
      assert.equal(await vault.lookup(login), login.database);
    });
  });

  test("reads a file by how it was written, whatever the key offers now", async () => {
    const file = path.join(folder, "switched.json");

    await sealedVault(file, reversed).keep(crm, "sealed");
    assert.equal(
      await sealedVault(file, {
        ...reversed,
        available: async () => await Promise.resolve(false),
      }).lookup(crm),
      "sealed",
    );
  });

  test("a file it can't open is a miss, not a failure", async () => {
    const file = path.join(folder, "broken.json");
    const broken = { ...reversed, open: async () => await Promise.resolve("not json") };

    await sealedVault(file, reversed).keep(crm, "kept");
    assert.equal(await sealedVault(file, broken).lookup(crm), null);
  });

  test("keeps nothing over a file it can't open, which stays as it was", async () => {
    const file = path.join(folder, "unopened.json");
    const broken = { ...reversed, open: async () => await Promise.resolve("not json") };

    await sealedVault(file, reversed).keep(crm, "kept");
    await assert.rejects(
      sealedVault(file, broken).keep({ ...crm, user: "lee" }, "new"),
      /can't be read/u,
    );
    assert.equal(await sealedVault(file, reversed).lookup(crm), "kept");
  });
});
