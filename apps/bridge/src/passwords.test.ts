import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { readStore } from "./config.ts";
import { fileVault } from "./passwords.ts";

const folder = await mkdtemp(path.join(tmpdir(), "bridge-vault-"));

after(async () => {
  await rm(folder, { force: true, recursive: true });
});

test("a password the server hands over is kept here, per login, readable by this user alone", async () => {
  const file = path.join(folder, "bridge.json");
  const vault = fileVault(file);
  const crm = { database: "crm", host: "localhost", port: 54_522, user: "kim" };
  const warehouse = { ...crm, database: "warehouse", host: "100.101.102.103" };

  assert.equal(await vault.lookup(crm), null);

  await vault.keep(crm, "first");
  await vault.keep(warehouse, "other");
  await vault.keep(crm, "second");

  assert.equal(await vault.lookup(crm), "second");
  assert.equal(await vault.lookup(warehouse), "other");
  assert.equal(await vault.lookup({ ...crm, port: 5432 }), null, "another port is another login");

  const { mode } = await stat(file);
  assert.equal((mode % 0o1000).toString(8), "600");
  const { passwords } = await readStore(file);
  assert.equal(passwords.length, 2);
  assert.doesNotMatch(await readFile(file, "utf-8"), /first/u);
});
